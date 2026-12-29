import { dropPrefetch } from './prefetch.js'
import { Router } from 'express'
import { narration, Category, Confirm, Genesis, Preferences, z } from '@weiwan/shared'
import { check, now, json } from './config.js'
import { many, atomic, run, template, update } from './db.js'
import {
  belongs,
  lineById,
  shelfBooks,
  progressChapter,
  lorePage,
  passages,
  activeLine,
  bookInfo,
  chapter,
  createBook,
  idle,
  listLore,
  progress,
  workspace,
} from './repository.js'
import { getModel } from './profiles.js'
import { research, withResearch } from './research.js'
import { structured } from './llm.js'
import { render } from './templates.js'

export const library: Router = Router()
library.get('/books', (req, res) => {
  if (req.query.view === 'shelf') {
    res.json(shelfBooks())
    return
  }
  res.json(many<{ id: string }>('SELECT id FROM books ORDER BY updated_at DESC').map((b) => bookInfo(b.id)))
})
library.post('/books/genesis', async (req, res) => {
  const p = Preferences.parse(req.body)
  const prompt = render(template('genesis'), {
    user_premise: p.user_premise,
    genre_and_tone: [p.genre, ...p.tone_tags].filter(Boolean).join('、') || '根据灵感选择',
    pov_mode: p.pov_mode,
    style_guide: [p.style_guide, '每章约 ' + p.target_chapter_words + ' 字', ...p.style_samples]
      .filter(Boolean)
      .join('\n'),
  })
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  const schema = Genesis.superRefine((v, ctx) => {
    if (!v.title_candidates.some((t) => t !== v.title))
      ctx.addIssue({
        code: 'custom',
        path: ['title_candidates'],
        message: '请提供至少一个与主书名不同的备选书名',
      })
    for (const key of ['initial_characters', 'world_rules'] as const) {
      if (new Set(v[key].map((o) => o.name)).size !== v[key].length)
        ctx.addIssue({ code: 'custom', path: [key], message: '同类条目名称必须各不相同' })
    }
  })
  const planner = getModel('planner')
  const refs = await research(
    planner,
    [p.genre, p.user_premise].join('\n'),
    controller.signal,
    p.user_premise,
  )
  const draft = await structured(
    planner,
    withResearch(prompt + '\n' + narration(p.pov_mode, 'plan'), refs, planner),
    schema,
    controller.signal,
    (data) => {
      const pack = data as Genesis
      if (Array.isArray(pack?.initial_chapters))
        for (const ch of pack.initial_chapters) {
          const legacy = ch as { title?: string; foreshadowing_plan?: string | string[] }
          if (!ch.chapter_title && legacy.title) ch.chapter_title = legacy.title
          if (!ch.foreshadowing_to_plant && legacy.foreshadowing_plan)
            ch.foreshadowing_to_plant = [legacy.foreshadowing_plan].flat()
        }
      return pack
    },
  )
  res.json({ ...draft, research: refs })
})
library.post(['/books/genesis/confirm', '/books'], (req, res) => {
  const data = Confirm.parse(req.body)
  res.status(201).json(createBook(data.preferences, data.draft))
})
library.get('/books/:id', (req, res) => {
  res.json(workspace(req.params.id))
})
library.put('/books/:id', (req, res) => {
  const id = req.params.id
  activeLine(id)
  idle(id)
  dropPrefetch(id)
  const data = z
    .object({
      title: z.string().trim().min(1).max(500),
      synopsis: z.string().max(60000),
      auto_prefetch_enabled: z.boolean(),
      spoiler_shield_enabled: z.boolean(),
    })
    .merge(Preferences)
    .partial()
    .parse(req.body)
  const {
    tone_tags,
    style_samples,
    banned_phrases,
    auto_prefetch_enabled,
    spoiler_shield_enabled,
    ...fields
  } = data
  update(
    'books',
    {
      ...fields,
      ...(tone_tags && { tone_tags_json: json(tone_tags) }),
      ...(style_samples && { style_samples_json: json(style_samples) }),
      ...(banned_phrases && { banned_phrases_json: json(banned_phrases) }),
      ...(auto_prefetch_enabled !== undefined && { auto_prefetch_enabled: +auto_prefetch_enabled }),
      ...(spoiler_shield_enabled !== undefined && { spoiler_shield_enabled: +spoiler_shield_enabled }),
      updated_at: now(),
    },
    'id=?',
    id,
  )
  res.json(workspace(id))
})
library.delete('/books/:id', (req, res) => {
  const id = req.params.id
  idle(id)
  dropPrefetch(id)
  atomic(() => {
    check(run('DELETE FROM books WHERE id=?', id).changes, '书籍不存在', 404)
  })
  res.json({ deleted: true })
})
library.post('/books/:id/passages', (req, res) => {
  const { branch_id, through, q } = z
    .object({
      branch_id: z.string().uuid(),
      through: z.number().int().min(1).max(2147483647),
      q: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .refine((s) => !/[\r\n\0]/.test(s), '请输入一行关键词'),
    })
    .parse(req.body)
  const line = activeLine(req.params.id)
  check(line.id === branch_id, '时间线已经切换，请重新打开本书', 409)
  res.json(passages(line, q, through))
})
library.get('/books/:id/lore', (req, res) => {
  const line = activeLine(req.params.id)
  if (req.query.category !== undefined) {
    const { category, q, offset, limit, branch_id } = z
      .object({
        category: Category,
        q: z.string().max(300).default(''),
        offset: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(100).default(40),
        branch_id: z.string().uuid().optional(),
      })
      .parse(req.query)
    check(!branch_id || branch_id === line.id, '时间线已经切换，请刷新后查看', 409)
    res.json(lorePage(line.id, category, q, offset, limit))
    return
  }
  res.json(listLore(line.id))
})
library.get('/chapters/:id', (req, res) => {
  res.json(chapter(req.params.id))
})
library.put('/chapters/:id/progress', (req, res) => {
  const data = z
    .object({
      pct: z.number().min(0).max(1),
      saved_at: z.number().int().nonnegative().safe().optional(),
      branch_id: z.string().uuid(),
    })
    .parse(req.body)
  // A pagehide save can arrive after a branch switch, so address the recorded line directly.
  const c = progressChapter(req.params.id),
    line = lineById(data.branch_id)
  check(belongs(line, c) && c.status !== 'planned', '章节不属于此时间线', 409)
  const saved = progress(line, c, data.pct, data.saved_at)
  res.json({ ok: true, saved })
})
