import { dropPrefetch } from './prefetch.js'
import { thawWorld } from './snapshots.js'
import { Router } from 'express'
import {
  narration,
  FollowUps,
  Generation,
  SelectionInput,
  z,
  countWords,
  type Lore,
  type Beat,
  type Revision,
  type Option,
  type Selected,
  type Clipping,
} from '@weiwan/shared'
import { check, json, now, parse, uid } from './config.js'
import { atomic, insert, must, many, one, run, template, update } from './db.js'
import {
  bookInfo,
  type Line,
  type World,
  type ChapterRow,
  activeChapter,
  freezeLine,
  activeLine,
  row,
  lineById,
  createChapter,
  createVolume,
  volumes,
  storeLore,
  saveWorld,
  idle,
  workspace,
  touch,
  options,
  listLore,
  makeLore,
  world,
  historySql,
} from './repository.js'
import { prepare, launch, validateModels } from './jobs.js'
import { type Intent, tail, trigger } from './context.js'
import { volumeFor } from './rolling.js'
import { saveOptions } from './archive.js'
import { getModel } from './profiles.js'
import { render } from './templates.js'
import { complete, structured } from './llm.js'

type Saved = { chapter: Omit<ChapterRow, 'content'>; options: Option[] }
type StoredRevision = Revision & { snapshot_json: string }
function requireSource(id: string, expected?: string, allowPending = false) {
  const { line, c } = activeChapter(id)
  idle(c.book_id)
  check(
    c.status === 'completed' ||
      (allowPending && c.status === 'archive_failed' && c.content.trim() && c.before_json),
    '请先完成本章归档',
    409,
  )
  if (expected) check(line.id === expected, '时间线已经切换，请重新选择', 409)
  return { line, c }
}

// The next chapter's starting state may contain edits made on this line after it
// forked. A shared ancestor's own snapshot would silently lose those edits.
export function stateAfter(line: Line, c: ChapterRow) {
  if (c.id === line.head_chapter_id) return world(line)
  const child = one<{ before_json: string }>(
    historySql +
      ' SELECT before_json FROM chapters WHERE id IN (SELECT id FROM history) AND parent_chapter_id=?',
    line.head_chapter_id,
    c.id,
  )
  return thawWorld(line.book_id, child?.before_json || c.world_json)
}
// For a rewrite we rewind facts learned in this chapter. Reapply the reader's
// explicit corrections and locks at the tip, without leaking later chapters.
export function stateForRewrite(line: Line, c: ChapterRow): World {
  const before = thawWorld(line.book_id, c.before_json)
  if (line.head_chapter_id !== c.id) return before
  const current = world(line)
  const changes = many<{ after_json: string }>(
    "SELECT after_json FROM memory_audit_logs WHERE branch_id=? AND chapter_id=? AND target_type='lore_entry' AND rolled_back=0 ORDER BY rowid",
    line.id,
    c.id,
  )
  const recorded = new Map(
    changes.map((x) => {
      const l = parse<Lore>(x.after_json)
      return [l.id, l]
    }),
  )
  const prior = new Map(before.lore.map((l) => [l.id, l]))
  const lore: Lore[] = []
  for (const edited of current.lore) {
    const previous = prior.get(edited.id)
    const auto = recorded.get(edited.id)
    if (!previous) {
      if (
        !edited.user_locked &&
        (auto ? auto.updated_at === edited.updated_at : edited.updated_at <= c.updated_at)
      )
        continue
      // A manually created entry cannot point at a chapter excluded by this fork.
      lore.push({
        ...edited,
        first_seen_chapter_id: c.parent_chapter_id,
        last_updated_chapter_id: c.parent_chapter_id,
      })
      continue
    }
    const next = { ...previous, user_locked: edited.user_locked }
    const base = auto ?? previous
    for (const k of [
      'category',
      'name',
      'static_profile',
      'always_include',
      'aliases',
      'keywords',
      'status',
      'dynamic_state',
      'knowledge',
    ] as const) {
      if (
        !auto &&
        ['status', 'dynamic_state', 'knowledge'].includes(k) &&
        edited.last_updated_chapter_id === c.id
      )
        continue
      if (json(edited[k]) !== json(base[k])) Object.assign(next, { [k]: edited[k] })
    }
    lore.push(next)
  }
  return { ...before, lore, master_outline: current.master_outline }
}
function uniqueName(line: Line, base: string) {
  let name = base,
    i = 2
  while (one('SELECT 1 FROM branches WHERE book_id=? AND name=?', line.book_id, name))
    name = base + ' · ' + i++
  return name
}
function activate(bookId: string, branchId: string) {
  idle(bookId)
  const line = lineById(branchId)
  check(line.book_id === bookId, '时间线与书籍不匹配')
  update('books', { active_branch_id: branchId, updated_at: now() }, 'id=?', bookId)
  return workspace(bookId)
}
// Chapters on a completed path are immutable. Only the prefix is shared. Every mutable record belongs to a line.
export function forkLine(
  parent: Line,
  source: ChapterRow,
  state: World,
  name: string,
  includeSource: boolean,
) {
  const id = uid(),
    time = now(),
    bookId = parent.book_id
  check(state?.volumes?.length && state.lore, '缺少该章节的历史状态，请先修复备份')
  const head = includeSource ? source.id : source.parent_chapter_id
  insert('branches', {
    id,
    book_id: bookId,
    name: uniqueName(parent, name),
    parent_id: parent.id,
    fork_index: source.chapter_index,
    head_chapter_id: head,
    master_outline: state.master_outline,
    seed_json: parent.seed_json,
    created_at: time,
    updated_at: time,
  })
  const line = lineById(id)
  for (const v of state.volumes)
    createVolume(line, {
      volume_index: v.volume_index,
      title: v.title,
      outline: v.outline,
      start_chapter: v.start_chapter,
      end_chapter: v.end_chapter,
      status: v.status,
      digest_summary: v.digest_summary,
    })
  for (const item of state.lore) storeLore(line, item)
  for (const goal of state.goals)
    insert('interventions', {
      id: uid(),
      book_id: bookId,
      branch_id: id,
      chapter_id: head,
      scope: 'global_arc',
      instruction: goal.instruction,
      status: 'applied',
      created_at: time,
    })
  for (const d of state.digests) insert('digests', { id: uid(), branch_id: id, ...d, created_at: time })
  if (head) {
    const prior = row(head)
    saveOptions(
      line,
      head,
      options(prior.branch_id, head)
        .map((o) => ({ ...o, selected: false }))
        .map(({ title, teaser, style_tag, planner_hint }) => ({ title, teaser, style_tag, planner_hint })),
    )
  }
  update('books', { active_branch_id: id, updated_at: time }, 'id=?', bookId)
  return line
}
function snapshotTo(source: ChapterRow, newId: string, reason: string) {
  const versions = many<StoredRevision>(
    'SELECT id,version_number,content,reason,created_at,snapshot_json FROM chapter_revisions WHERE chapter_id=? ORDER BY version_number',
    source.id,
  )
  for (const v of versions) insert('chapter_revisions', { ...v, id: uid(), chapter_id: newId })
  const { content, ...meta } = source
  const value: Saved = { chapter: meta, options: options(source.branch_id, source.id) }
  insert('chapter_revisions', {
    id: uid(),
    chapter_id: newId,
    version_number: source.revision,
    content,
    reason,
    snapshot_json: json(value),
    created_at: now(),
  })
  update('chapters', { revision: source.revision + 1 }, 'id=?', newId)
}
function branchChapter(line: Line, c: ChapterRow, reason: string, blank = false) {
  const v = volumes(line.id).find((x) => x.volume_index === c.volume_index) ?? volumes(line.id).at(-1)!
  const id = createChapter(line, c.chapter_index, v.id, blank ? null : parse<Beat>(c.beat_sheet_json))
  snapshotTo(c, id, reason)
  return id
}
function checkSelection(line: Line, c: ChapterRow, s: Selected) {
  check(
    s.branch_id === line.id &&
      s.revision === c.revision &&
      s.end > s.start &&
      c.content.slice(s.start, s.end) === s.excerpt &&
      s.end <= c.content.length,
    '选段或版本已经变更，请重新选择',
    409,
  )
  check(
    !/[\ud800-\udbff]$/.test(c.content.slice(0, s.start)) &&
      !/[\ud800-\udbff]$/.test(c.content.slice(0, s.end)),
    '请选择完整字符',
  )
}
const revisionSchema = z.object({
  instruction: z.string().trim().min(1, '请填写修改意见').max(8000),
  branchName: z.string().trim().max(80).optional(),
})
const rewrite = revisionSchema.extend({
  mode: z.enum(['rewrite', 'fork']).default('rewrite'),
  expectedBranchId: z.string().uuid().optional(),
})
const edit = SelectionInput.merge(revisionSchema)
export const branches: Router = Router()
// Reader clippings are personal: no lore entry, generation job or book edit.
// Validate against the source revision even when the chapter is inherited.
branches.post('/chapters/:id/clippings', (req, res) => {
  const s = SelectionInput.parse(req.body)
  const { line, c } = activeChapter(req.params.id)
  check(c.status === 'completed', '本章归档后才能收进书摘', 409)
  checkSelection(line, c, s)
  check(s.excerpt.trim(), '请选择一段正文')
  const id = uid()
  const saved = run(
    `INSERT INTO clippings(id,book_id,branch_id,chapter_id,revision,start,end,excerpt,created_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(branch_id,chapter_id,revision,start,end) DO NOTHING`,
    id,
    c.book_id,
    line.id,
    c.id,
    s.revision,
    s.start,
    s.end,
    s.excerpt,
    now(),
  ).changes
  res.status(saved ? 201 : 200).json({ saved: !!saved })
})
branches.get('/books/:id/clippings', (req, res) => {
  const { branch_id, q, offset, order } = z
    .object({
      branch_id: z.string().uuid(),
      q: z.string().trim().max(120).default(''),
      order: z.enum(['recent', 'chapter']).default('recent'),
      offset: z.coerce.number().int().nonnegative().max(2147483647).default(0),
    })
    .parse(req.query)
  const line = activeLine(req.params.id)
  check(line.id === branch_id, '时间线已经切换，请重新打开本书', 409)
  // The common newest-first path can use clippings_by_line without scanning excerpts.
  const join = 'JOIN chapters c INDEXED BY chapters_catalog ON c.id=x.chapter_id'
  const where =
    'WHERE x.branch_id=? AND x.book_id=?' +
    (q ? ' AND (instr(lower(x.excerpt),lower(?))>0 OR instr(lower(c.title),lower(?))>0)' : '')
  const args = [line.id, line.book_id, ...(q ? [q, q] : [])]
  const sorting = order === 'chapter' ? 'c.chapter_index,x.start,x.end,x.id' : 'x.created_at DESC,x.id DESC'
  const { total } = must<{ total: number }>(
    `SELECT count(*) total FROM clippings x ${q ? join : ''} ${where}`,
    ...args,
  )
  const items = many<Clipping>(
    `SELECT x.id,x.branch_id,x.chapter_id,x.revision,x.start,x.end,x.excerpt,x.created_at,c.title,c.chapter_index
    FROM clippings x ${join} ${where} ORDER BY ${sorting} LIMIT 20 OFFSET ?`,
    ...args,
    offset,
  )
  res.json({ items, more: offset + items.length < total, total })
})
branches.delete('/books/:id/clippings/:clip', (req, res) => {
  const line = activeLine(req.params.id)
  check(
    run(
      'DELETE FROM clippings WHERE id=? AND book_id=? AND branch_id=?',
      req.params.clip,
      line.book_id,
      line.id,
    ).changes,
    '书摘已删除或不在当前时间线上',
    404,
  )
  res.json({ deleted: true })
})
branches.post('/books/:id/branches/:branchId/activate', (req, res) => {
  res.json(activate(req.params.id, req.params.branchId))
})
branches.post('/chapters/:id/activate-branch', (req, res) => {
  const c = row(req.params.id)
  res.json(activate(c.book_id, c.branch_id))
})
branches.put('/books/:id/branches/:branchId', (req, res) => {
  const b = lineById(req.params.branchId)
  check(b.book_id === req.params.id, '时间线与书籍不匹配')
  idle(b.book_id)
  update(
    'branches',
    { name: z.string().trim().min(1).max(80).parse(req.body.name), updated_at: now() },
    'id=?',
    b.id,
  )
  res.json(workspace(b.book_id))
})
branches.post('/chapters/:id/rewrite/stream', (req, res) => {
  const d = rewrite.parse(req.body)
  const { line, c } = requireSource(req.params.id, d.expectedBranchId)
  validateModels()
  const job = atomic(() => {
    const after = d.mode === 'fork'
    const state = after ? stateAfter(line, c) : stateForRewrite(line, c)
    const name =
      d.branchName ||
      (after ? '分支 · 第 ' + c.chapter_index + ' 章后' : '重写 · 第 ' + c.chapter_index + ' 章')
    const branch = forkLine(line, c, state, name, after)
    const id = after
      ? createChapter(
          branch,
          c.chapter_index + 1,
          volumeFor(volumes(branch.id), c.chapter_index + 1).id,
          null,
        )
      : branchChapter(branch, c, '整章重写前')
    const data: Intent = {
      ...Generation.parse({ interventionText: d.instruction }),
      operation: d.mode,
      sourceId: c.id,
      original: after ? undefined : c.content,
    }
    return prepare(branch, row(id), data, d.mode)
  })
  launch(job, res)
})
branches.post('/chapters/:id/fork-from-excerpt/stream', (req, res) => {
  const d = edit.parse(req.body)
  const { line, c } = requireSource(req.params.id, d.branch_id)
  checkSelection(line, c, d)
  validateModels()
  const job = atomic(() => {
    const branch = forkLine(
      line,
      c,
      stateForRewrite(line, c),
      d.branchName || '段落重演 · 第 ' + c.chapter_index + ' 章',
      false,
    )
    const id = branchChapter(branch, c, '段落重演前', true)
    const prefix = c.content.slice(0, d.end)
    update('chapters', { content: prefix, word_count: countWords(prefix), title: c.title }, 'id=?', id)
    const data: Intent = {
      ...Generation.parse({ scope: 'paragraph_fork', interventionText: d.instruction }),
      operation: 'paragraph_fork',
      sourceId: c.id,
      selectedExcerpt: d.excerpt,
    }
    return prepare(branch, row(id), data, 'paragraph_fork')
  })
  launch(job, res)
})
// A preview can refine an unsaved draft. Always verify the original range
// separately, so that a model reply can never change where the edit is applied.
const target = SelectionInput.extend({ excerpt: z.string().min(1), whole: z.boolean().default(false) })
function editSource(id: string, d: z.infer<typeof target>) {
  const { line, c } = requireSource(id, d.branch_id, true)
  checkSelection(line, c, d)
  if (d.whole) check(d.start === 0 && d.end === c.content.length, '整章修改需要完整正文', 409)
  return { line, c }
}
branches.post('/chapters/:id/excerpt-rewrite', async (req, res) => {
  const d = target.merge(revisionSchema).extend({ draft: z.string().optional() }).parse(req.body)
  const { line, c } = editSource(req.params.id, d)
  const draft = d.draft ?? d.excerpt
  check(draft.trim(), '请先填写要修改的内容')
  const context = stateForRewrite(line, c)
  const matched = trigger(
    context.lore,
    draft,
    parse<Beat | null>(c.beat_sheet_json)?.featured_characters ?? [],
  )
  const prompt = render(template('rewrite'), {
    before: tail(c.content.slice(0, d.start), 1600),
    after: c.content.slice(d.end, d.end + 1600),
    excerpt: draft,
    lore: matched.map(({ entry: l }) => l.name + ' ' + l.static_profile + ' ' + l.dynamic_state).join('\n'),
    instruction: d.instruction,
  })
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  const { text } = await complete(
    getModel('writer'),
    [
      {
        role: 'system',
        content:
          narration(bookInfo(line.book_id).pov_mode, 'excerpt') +
          (d.whole
            ? '以下选中内容是本章全文。以它为底稿，只改读者要求的地方，保留其他段落，返回完整正文，不含章名。'
            : '') +
          '参考原稿约 ' +
          countWords(draft) +
          ' 字的篇幅，按改写要求灵活调整。',
      },
      { role: 'user', content: prompt },
    ],
    { signal: controller.signal, onText: () => {} },
  )
  const replacement = text.trim()
  check(replacement, '模型没有返回改写内容', 502)
  res.json({ original: d.excerpt, replacement })
})
// Save locally before any optional archive request. Each edition keeps the
// original path and snapshots, even when there is no model or the network fails.
function pendingEdition(
  branch: Line,
  source: ChapterRow,
  reason: string,
  title: string,
  content: string,
  snapshot: string,
  intent: Intent,
) {
  const id = branchChapter(branch, source, reason)
  update(
    'chapters',
    {
      status: 'archive_failed',
      parent_chapter_id: branch.head_chapter_id,
      title,
      content,
      word_count: countWords(content),
      before_json: freezeLine(branch),
      prompt_snapshot_json: snapshot,
      request_json: json(intent),
      updated_at: now(),
    },
    'id=?',
    id,
  )
  touch(branch.book_id)
  return id
}
branches.post('/chapters/:id/editions', (req, res) => {
  const d = target
    .extend({
      replacement: z.string(),
      title: z.string().trim().min(1).optional(),
      instruction: z.string().trim().max(8000).default(''),
    })
    .parse(req.body)
  const { line, c } = editSource(req.params.id, d)
  const title = d.whole ? (d.title ?? c.title) : c.title
  check(!/[\r\n]/.test(title), '章名请写在一行内')
  const content = c.content.slice(0, d.start) + d.replacement + c.content.slice(d.end)
  check(content.trim(), '请保留正文')
  check(content !== c.content || title !== c.title, '正文和章名没有变化')
  const reason = (d.whole ? '整章' : '选段') + (d.instruction ? '按意见修改前' : '手动修改前')
  const id = atomic(() => {
    const branch = forkLine(
      line,
      c,
      stateForRewrite(line, c),
      '修订 · 第 ' + c.chapter_index + ' 章 v' + (c.revision + 1),
      false,
    )
    return pendingEdition(branch, c, reason, title, content, c.prompt_snapshot_json, {
      ...Generation.parse({ interventionText: d.instruction }),
      sourceId: c.id,
      operation: 'excerpt_rewrite',
    })
  })
  dropPrefetch(line.book_id)
  res.status(201).json({ chapter_id: id })
})
branches.post('/chapters/:id/excerpt-rewrite/confirm/stream', (req, res) => {
  const d = edit.extend({ replacement: z.string().min(1).max(50000) }).parse(req.body)
  const { line, c } = requireSource(req.params.id, d.branch_id)
  checkSelection(line, c, d)
  validateModels(true)
  const job = atomic(() => {
    const branch = forkLine(
      line,
      c,
      stateForRewrite(line, c),
      d.branchName || '局部修订 · 第 ' + c.chapter_index + ' 章',
      false,
    )
    const id = branchChapter(branch, c, '局部改写前')
    const content = c.content.slice(0, d.start) + d.replacement + c.content.slice(d.end)
    update(
      'chapters',
      {
        content,
        word_count: countWords(content),
        title: c.title,
        prompt_snapshot_json: c.prompt_snapshot_json,
      },
      'id=?',
      id,
    )
    const data: Intent = {
      ...Generation.parse({ interventionText: d.instruction }),
      operation: 'excerpt_rewrite',
      sourceId: c.id,
      selectedExcerpt: d.excerpt,
    }
    return prepare(branch, row(id), data, 'excerpt_rewrite', true)
  })
  launch(job, res, true)
})
branches.post('/chapters/:id/excerpt-lore', (req, res) => {
  const d = SelectionInput.extend({
    name: z.string().trim().min(1).max(250),
    category: z.enum(['rule', 'foreshadowing', 'item', 'faction', 'location', 'character']),
    user_locked: z.boolean().default(true),
  }).parse(req.body)
  const { line, c } = requireSource(req.params.id, d.branch_id)
  checkSelection(line, c, d)
  const entry = makeLore(
    {
      name: d.name,
      category: d.category,
      static_profile: d.excerpt,
      user_locked: d.user_locked,
      keywords: [d.name],
    },
    c.id,
  )
  atomic(() => {
    storeLore(line, entry)
    saveWorld(line)
    touch(c.book_id)
  })
  res.status(201).json(entry)
})
branches.get('/chapters/:id/revisions', (req, res) => {
  const { c } = activeChapter(req.params.id)
  res.json(
    many<Revision>(
      `SELECT id,version_number,reason,created_at,content,json_extract(snapshot_json,'$.chapter.title') AS title FROM chapter_revisions WHERE chapter_id=? ORDER BY version_number DESC`,
      c.id,
    ),
  )
})
branches.post('/chapters/:id/revisions/:revId/restore', (req, res) => {
  const expected = z
    .object({ branch_id: z.string().uuid().optional(), revision: z.number().int().optional() })
    .parse(req.body ?? {})
  const { line, c } = requireSource(req.params.id, expected.branch_id, true)
  check(expected.revision === undefined || expected.revision === c.revision, '版本已经变更，请重新打开', 409)
  const item = must<StoredRevision>(
    'SELECT * FROM chapter_revisions WHERE id=? AND chapter_id=?',
    req.params.revId,
    c.id,
  )
  const { chapter: old, options: opts } = parse<Saved>(item.snapshot_json)
  const restored = atomic(() => {
    const pending = old.status === 'archive_failed'
    const origin = thawWorld(line.book_id, pending ? old.before_json : old.world_json)
    const branch = forkLine(
      line,
      c,
      origin,
      '恢复 · 第 ' + c.chapter_index + ' 章 v' + item.version_number,
      false,
    )
    if (pending)
      return pendingEdition(
        branch,
        c,
        '恢复旧版前',
        old.title,
        item.content,
        old.prompt_snapshot_json,
        parse<Intent>(old.request_json),
      )
    const newId = branchChapter(branch, c, '恢复旧版前')
    // Patch only relational references. Prose and prompts remain intact.
    const replace = (id: string | null) => (id === old.id ? newId : id)
    for (const l of listLore(branch.id))
      storeLore(branch, {
        ...l,
        first_seen_chapter_id: replace(l.first_seen_chapter_id),
        last_updated_chapter_id: replace(l.last_updated_chapter_id),
      })
    update(
      'chapters',
      {
        parent_chapter_id: old.parent_chapter_id,
        title: old.title,
        beat_sheet_json: old.beat_sheet_json,
        content: item.content,
        summary: old.summary,
        timeline_marker: old.timeline_marker,
        word_count: old.word_count,
        status: 'completed',
        prompt_snapshot_json: old.prompt_snapshot_json,
        token_usage_json: old.token_usage_json,
        warnings_json: old.warnings_json,
        events_json: old.events_json,
        before_json: old.before_json,
        request_json: old.request_json,
        updated_at: now(),
      },
      'id=?',
      newId,
    )
    saveOptions(
      branch,
      newId,
      opts.map(({ title, teaser, style_tag, planner_hint }) => ({ title, teaser, style_tag, planner_hint })),
    )
    update('branches', { head_chapter_id: newId }, 'id=?', branch.id)
    const vs = volumes(branch.id)
    for (const plan of origin.plans || []) {
      if (plan.chapter_index > c.chapter_index)
        createChapter(branch, plan.chapter_index, volumeFor(vs, plan.chapter_index).id, plan.beat_sheet)
    }
    saveWorld(lineById(branch.id))
    touch(c.book_id)
    return newId
  })
  dropPrefetch(line.book_id)
  res.json({
    chapter_id: restored,
    pending: old.status === 'archive_failed',
    workspace: workspace(c.book_id),
  })
})
branches.post('/chapters/:id/branch-options/regenerate', async (req, res) => {
  const { line, c } = requireSource(req.params.id, req.body.expectedBranchId)
  check(c.id === line.head_chapter_id, '仅能为最新章节重选走向')
  const old = options(line.id, c.id)
  const prompt = render(template('options'), {
    tail: tail(c.content),
    context: [
      c.summary,
      c.timeline_marker,
      line.master_outline,
      ...listLore(line.id)
        .filter((l) => l.category === 'foreshadowing' && l.status === 'active')
        .map((l) => l.static_profile),
    ].join('\n'),
    previous: json(old),
  })
  const data = await structured(getModel('archivist'), prompt, FollowUps)
  requireSource(c.id, line.id)
  check(
    activeLine(c.book_id).head_chapter_id === c.id && options(line.id, c.id)[0]?.id === old[0]?.id,
    '章节或卡片已变更，请刷新',
    409,
  )
  atomic(() => saveOptions(line, c.id, data.next_branch_options))
  res.json(options(line.id, c.id))
})
