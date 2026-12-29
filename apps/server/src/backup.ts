import { historyValidator, type HistoryPart } from './snapshots.js'
import { Router } from 'express'
import {
  CoverArt,
  Beat,
  ModelInput,
  Preferences,
  SelectionInput,
  LoreInput,
  BranchOption,
  chapterName,
  countWords,
  z,
} from '@weiwan/shared'
import { db, many, one, must, insert, run, update, atomic, setting, setSetting } from './db.js'
import { check, json, now, parse, uid } from './config.js'
import {
  activeLine,
  bookInfo,
  historySql,
  idle,
  volumes,
  lineById,
  sampleOnShelf,
  sampleSource,
} from './repository.js'
import { defaults } from './templates.js'
import { publicProfiles } from './profiles.js'

const tables = [
  'books',
  'book_covers',
  'branches',
  'volumes',
  'chapters',
  'chapter_revisions',
  'interventions',
  'lore_entries',
  'memory_audit_logs',
  'branch_options',
  'reading_progress',
  'digests',
  'tasks',
  'history_objects',
  'clippings',
] as const
type Table = (typeof tables)[number]
type RecordData = Record<string, string | number | null>
type Bundle = Record<Table, RecordData[]>
const columns = Object.fromEntries(
  tables.map((t) => [
    t,
    many<{ name: string; type: string; notnull: number; pk: number }>('PRAGMA table_info(' + t + ')'),
  ]),
) as Record<Table, { name: string; type: string; notnull: number; pk: number }[]>
const templateSchema = z.object({
  template_key: z.string().refine((k) => Object.hasOwn(defaults, k)),
  content: z.string().trim().min(1).max(60000),
})
const Data = z.object({
  format: z.literal('weiwan'),
  version: z.union([z.literal(1), z.literal(2)]),
  created_at: z.string(),
  works: z.array(z.record(z.array(z.record(z.union([z.string(), z.number().finite(), z.null()]))))).max(5000),
  models: z.array(z.unknown()).max(1000).optional(),
  preferences: z
    .object({
      templates: z.array(templateSchema).max(64),
      banned_phrases: z.array(z.string().max(100)).max(300),
    })
    .optional(),
})
export function packWork(bookId: string): Bundle {
  idle(bookId)
  activeLine(bookId)
  const rows = {} as Bundle
  for (const t of tables) {
    const where =
      t === 'books'
        ? 'id=?'
        : t === 'chapter_revisions'
          ? 'chapter_id IN (SELECT id FROM chapters WHERE book_id=?)'
          : t === 'reading_progress' || t === 'digests'
            ? 'branch_id IN (SELECT id FROM branches WHERE book_id=?)'
            : 'book_id=?'
    rows[t] = many<RecordData>('SELECT * FROM ' + t + ' WHERE ' + where + ' ORDER BY rowid', bookId)
  }
  return rows
}
export function backup(id?: string) {
  const ids = id ? [id] : many<{ id: string }>('SELECT id FROM books ORDER BY created_at').map((b) => b.id)
  const global = id
    ? {}
    : {
        preferences: {
          templates: many('SELECT template_key,content FROM prompt_templates WHERE is_custom=1'),
          banned_phrases: parse(setting('banned_phrases', '[]')),
        },
        models: publicProfiles()
          .filter((m) => !m.environment)
          .map(
            ({
              name,
              base_url,
              model_name,
              roles,
              temperature,
              top_p,
              max_tokens,
              context_limit,
              json_mode,
              reasoning_effort,
              reasoning_protocol,
              defaults,
            }) => ({
              name,
              base_url,
              model_name,
              roles,
              temperature,
              top_p,
              max_tokens,
              context_limit,
              json_mode,
              reasoning_effort,
              reasoning_protocol,
              defaults,
            }),
          ),
      }
  return { format: 'weiwan', version: 2, created_at: now(), works: ids.map(packWork), ...global }
}
export function asText(id: string, markdown: boolean, branch?: string) {
  const b = must<{ title: string; synopsis: string }>('SELECT title,synopsis FROM books WHERE id=?', id),
    line = branch ? lineById(branch) : activeLine(id)
  check(line.book_id === id, '时间线与本书不匹配')
  const vs = new Map(volumes(line.id).map((v) => [v.volume_index, v.title]))
  const out = [(markdown ? '# ' : '') + b.title, b.synopsis]
  let volume = -1
  const written = many<{ chapter_index: number; volume_index: number; title: string; content: string }>(
    historySql +
      ` SELECT c.chapter_index,v.volume_index,c.title,c.content
       FROM history h JOIN chapters c ON c.id=h.id JOIN volumes v ON v.id=c.volume_id
       WHERE c.status='completed' AND c.book_id=? ORDER BY c.chapter_index`,
    line.head_chapter_id,
    id,
  )
  // An explicitly saved offline edition is readable and exportable before its
  // memory is rebuilt. Never include a partially generated chapter.
  const pending = one<(typeof written)[number]>(
    `SELECT c.chapter_index,v.volume_index,c.title,c.content FROM chapters c JOIN volumes v ON v.id=c.volume_id
      WHERE c.branch_id=? AND c.status='archive_failed' AND c.revision>1 AND c.content<>''
      AND json_extract(c.request_json,'$.operation')='excerpt_rewrite' AND c.parent_chapter_id IS ?`,
    line.id,
    line.head_chapter_id,
  )
  if (pending) written.push(pending)
  for (const ref of written) {
    if (volume !== ref.volume_index) {
      volume = ref.volume_index
      out.push((markdown ? '## ' : '') + '第 ' + volume + ' 卷　' + (vs.get(volume) || ''))
    }
    out.push(
      (markdown ? '### ' : '') + '第 ' + ref.chapter_index + ' 章　' + chapterName(ref.title),
      ref.content,
    )
  }
  return out.join('\n\n') + '\n'
}
const uuid = z.string().uuid()
const refs = [
  'id',
  'active_branch_id',
  'book_id',
  'branch_id',
  'parent_id',
  'parent_chapter_id',
  'chapter_id',
  'volume_id',
  'head_chapter_id',
  'source_chapter_id',
  'first_seen_chapter_id',
  'last_updated_chapter_id',
  'batch_id',
  'target_id',
  'branchOptionId',
  'sourceId',
  'expectedHeadId',
  'expectedBranchId',
]
const identifiers = new Set(refs)
const nestedJson = new Set([
  'world_json',
  'before_json',
  'after_json',
  'request_json',
  'snapshot_json',
  'seed_json',
  'prompt_snapshot_json',
  'value_json',
])
const renameKeys = new Set(['__proto__', 'prototype', 'constructor'])
function transform(value: unknown, ids: Map<string, string>, depth = 0): unknown {
  check(depth < 28, '备份嵌套层级过深')
  if (Array.isArray(value)) return value.map((v) => transform(v, ids, depth + 1))
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = Object.create(null)
    for (const [key, v] of Object.entries(value)) {
      check(!renameKeys.has(key), '备份字段不合法')
      if (identifiers.has(key) && typeof v === 'string' && v) {
        uuid.parse(v)
        if (!ids.has(v)) ids.set(v, uid())
        result[key] = ids.get(v)
      } else if (nestedJson.has(key) && typeof v === 'string' && v) {
        result[key] = json(transform(parse(v), ids, depth + 1))
      } else result[key] = transform(v, ids, depth + 1)
    }
    return result
  }
  return value
}
function validate(data: Bundle) {
  for (const t of tables) {
    check(Array.isArray(data[t]), '备份缺少表 ' + t)
    const names = columns[t]
    for (const r of data[t]) {
      check(Object.keys(r).length === names.length, '备份字段数不匹配 · ' + t)
      for (const f of names) {
        const v = r[f.name]
        check(
          Object.hasOwn(r, f.name) &&
            ((v === null && !f.notnull && !f.pk) || typeof v === (f.type === 'TEXT' ? 'string' : 'number')),
          '备份字段不合法 · ' + t + '.' + f.name,
        )
        if (v && f.name.endsWith('_json')) parse(String(v))
        if (v && identifiers.has(f.name)) uuid.parse(v)
      }
    }
  }
  check(data.books.length === 1 && data.branches.length, '缺少书籍主体或时间线')
  const b = data.books[0]
  check(data.book_covers.length <= 1, '同一本书只能有一个封面')
  for (const cover of data.book_covers) {
    check(cover.book_id === b.id, '封面与书籍不匹配')
    uuid.parse(cover.stamp)
    CoverArt.parse(cover.art)
  }
  const map = (t: Table) => new Map(data[t].map((r) => [String(r.id), r]))
  const lines = map('branches'),
    chapters = map('chapters'),
    vols = map('volumes')
  const validateWorld = historyValidator(data.history_objects as unknown as HistoryPart[], chapters)
  const valid = (key: unknown, table: Map<string, RecordData>) => key === null || table.has(String(key))
  check(b.title && lines.has(String(b.active_branch_id)), '当前时间线不存在')
  Preferences.parse({
    ...b,
    tone_tags: parse(String(b.tone_tags_json)),
    style_samples: parse(String(b.style_samples_json)),
    banned_phrases: parse(String(b.banned_phrases_json)),
  })
  for (const t of tables)
    for (const r of data[t]) {
      if ('book_id' in r) check(r.book_id === b.id, '书籍引用超出范围')
      if ('branch_id' in r) check(lines.has(String(r.branch_id)), '无效的时间线引用')
      for (const k of [
        'head_chapter_id',
        'parent_chapter_id',
        'chapter_id',
        'source_chapter_id',
        'first_seen_chapter_id',
        'last_updated_chapter_id',
      ])
        if (k in r) check(valid(r[k], chapters), '无效的章节引用')
    }
  for (const line of data.branches) {
    check(
      valid(line.parent_id, lines) && data.volumes.some((v) => v.branch_id === line.id),
      '分支来源或卷缺失',
    )
    validateWorld(String(line.seed_json))
    const visited = new Set()
    let at: RecordData | undefined = line
    while (at) {
      check(!visited.has(at.id), '时间线发生循环引用')
      visited.add(at.id)
      at = lines.get(String(at.parent_id))
    }
  }
  for (const c of data.chapters) {
    check(vols.get(String(c.volume_id))?.branch_id === c.branch_id, '章节与卷不匹配')
    const parent = chapters.get(String(c.parent_chapter_id))
    check(Number.isSafeInteger(c.chapter_index) && Number(c.chapter_index) > 0, '章节序号错误')
    if (parent)
      check(
        Number(c.chapter_index) === Number(parent.chapter_index) + 1 && parent.status === 'completed',
        '章节顺序错误',
      )
    if (c.status === 'completed')
      check(
        (parent || c.chapter_index === 1) && c.content && c.world_json && c.before_json,
        '已完成章节缺少正文或快照',
      )
    if (c.beat_sheet_json !== 'null') Beat.parse(parse(String(c.beat_sheet_json)))
    validateWorld(String(c.world_json))
    validateWorld(String(c.before_json))
    z.array(z.string()).parse(parse(String(c.warnings_json)))
    z.array(z.object({ event: z.string(), cause: z.string(), witnesses: z.array(z.string()) })).parse(
      parse(String(c.events_json)),
    )
    const snap = parse<Record<string, unknown>>(String(c.prompt_snapshot_json))
    if (Object.keys(snap).length)
      z.object({
        messages: z.array(z.object({ role: z.string(), content: z.string() })),
        hits: z.array(z.object({ name: z.string(), reason: z.string() })),
        layers: z.array(z.object({ name: z.string(), tokens: z.number(), content: z.string() })),
      }).parse(snap)
    c.word_count = countWords(String(c.content))
  }
  const paths = new Map<string, Set<string>>()
  for (const item of data.clippings) {
    const s = SelectionInput.parse(item)
    const c = chapters.get(String(item.chapter_id))
    check(
      c &&
        c.status === 'completed' &&
        s.revision === c.revision &&
        s.end <= String(c.content).length &&
        s.excerpt.trim() &&
        String(c.content).slice(s.start, s.end) === s.excerpt,
      '书摘与原文不符',
    )
    check(
      uuid.safeParse(item.id).success &&
        typeof item.created_at === 'string' &&
        Number.isFinite(Date.parse(item.created_at)),
      '书摘记录无效',
    )
    if (!paths.has(s.branch_id)) {
      const path = new Set<string>()
      let head = lines.get(s.branch_id)?.head_chapter_id
      while (head && !path.has(String(head))) {
        path.add(String(head))
        head = chapters.get(String(head))?.parent_chapter_id
      }
      paths.set(s.branch_id, path)
    }
    check(paths.get(s.branch_id)?.has(String(c.id)), '书摘不在所选时间线上')
  }
  for (const l of data.lore_entries)
    LoreInput.parse({
      ...l,
      user_locked: !!l.user_locked,
      always_include: !!l.always_include,
      keywords: parse(String(l.keywords_json)),
      aliases: parse(String(l.aliases_json)),
      knowledge: parse(String(l.knowledge_json)),
    })
  for (const opt of data.branch_options) BranchOption.parse(opt)
  for (const rev of data.chapter_revisions) {
    const saved = z
      .object({
        chapter: z.object({
          id: uuid,
          parent_chapter_id: uuid.nullable(),
          world_json: z.string(),
          before_json: z.string(),
          beat_sheet_json: z.string(),
          title: z.string(),
          summary: z.string(),
        }),
        options: z.array(BranchOption),
      })
      .parse(parse(String(rev.snapshot_json)))
    check(valid(saved.chapter.parent_chapter_id, chapters), '快照章节不在本书内')
    validateWorld(saved.chapter.world_json)
    validateWorld(saved.chapter.before_json)
  }
}
function unpack(source: Bundle) {
  validate(source)
  const work = transform(source, new Map()) as Bundle
  const book = work.books[0],
    base = String(book.title)
  let n = 1
  while (one('SELECT 1 FROM books WHERE title=?', book.title)) book.title = base + '（导入 ' + n++ + '）'
  for (const task of work.tasks) if (task.status === 'running') task.status = 'interrupted'
  for (const c of work.chapters) {
    if (c.status === 'archiving') c.status = 'archive_failed'
    if (c.status === 'generating') c.status = 'paused'
  }
  for (const t of tables) for (const record of work[t]) insert(t, record)
  return { id: book.id, title: book.title }
}
export function importBackup(raw: unknown, settings = false, profiles = false) {
  const parsed = Data.parse(raw)
  try {
    return atomic(() => {
      db.pragma('defer_foreign_keys = ON')
      const imported = parsed.works.map((w) =>
        unpack({
          clippings: [],
          book_covers: [],
          ...(parsed.version === 1 ? { history_objects: [] } : {}),
          ...w,
        } as unknown as Bundle),
      )
      check(!many('PRAGMA foreign_key_check').length, '备份包含无法恢复的关联')
      if (settings && parsed.preferences) {
        setSetting('banned_phrases', json(parsed.preferences.banned_phrases))
        run('UPDATE prompt_templates SET is_custom=0')
        for (const [key, t] of Object.entries(defaults))
          update('prompt_templates', { content: t.content, updated_at: now() }, 'template_key=?', key)
        for (const t of parsed.preferences.templates)
          update(
            'prompt_templates',
            { content: t.content, is_custom: 1, updated_at: now() },
            'template_key=?',
            t.template_key,
          )
      }
      let modelCount = 0
      if (profiles && parsed.version === 2) {
        for (const record of parsed.models || []) {
          const {
            name,
            base_url,
            model_name,
            roles,
            temperature,
            top_p,
            max_tokens,
            context_limit,
            json_mode,
            reasoning_effort,
            reasoning_protocol,
          } = ModelInput.parse(record)
          // An imported address must never receive an existing user's API key or
          // start handling requests automatically. Binding requires a separate click.
          insert('llm_profiles', {
            id: uid(),
            name: ('导入 · ' + name).slice(0, 500),
            base_url,
            api_key: '',
            model_name,
            roles_json: json(roles),
            temperature,
            top_p,
            max_tokens,
            context_limit,
            json_mode: +json_mode,
            reasoning_effort,
            reasoning_protocol,
            // Restoring a backup must not enable external search or copy credentials.
            web_search: 'off',
            created_at: now(),
            updated_at: now(),
          })
          modelCount++
        }
      }
      return { imported, modelCount }
    })
  } catch (e) {
    if (e instanceof SyntaxError) check(false, '备份包含损坏的 JSON 数据')
    if (e instanceof Error && 'code' in e && String(e.code).startsWith('SQLITE_'))
      check(false, '备份数据不完整或关联冲突，已取消导入')
    throw e
  }
}
export const transfer: Router = Router()
transfer.get('/books/:id/export', (req, res) => {
  const format = z.enum(['txt', 'md', 'json']).parse(req.query.format || 'txt')
  const id = req.params.id,
    book = bookInfo(id)
  const branch = typeof req.query.branch === 'string' ? req.query.branch : undefined
  const contents = format === 'json' ? json(backup(id)) : asText(id, format === 'md', branch)
  res.attachment(book.title.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 120) + '.' + format)
  res
    .type(format === 'md' ? 'text/markdown' : format === 'txt' ? 'text/plain' : 'application/json')
    .send(contents)
})
transfer.get('/backup', (_, res) => {
  const data = backup()
  res.attachment('weiwan-' + now().slice(0, 10) + '.json').json(data)
})
transfer.post('/books/import', (req, res) => {
  if (req.query.sample !== undefined) {
    const key = z.enum(['Tide', 'Tomorrow']).parse(req.query.sample)
    const found = sampleOnShelf(key)
    if (found) {
      res.json({ imported: [found], existing: true })
      return
    }
    const result = atomic(() => {
      const data = importBackup(req.body)
      const first = data.imported[0]
      check(
        data.imported.length === 1 &&
          sampleSource(req.body.works[0].books[0].created_at, String(first.id)) === key,
        '试读文件不匹配',
      )
      return data
    })
    res.status(201).json(result)
    return
  }
  const allow = req.query.preferences === '1'
  res.status(201).json(importBackup(req.body, allow, req.query.profiles === '1'))
})
