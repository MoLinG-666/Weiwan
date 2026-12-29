import { Router } from 'express'
import { Generation, chapterName, countWords, type Beat, type Snapshot } from '@weiwan/shared'
import { check, errText, json, now, uid } from './config.js'
import { one, update } from './db.js'
import {
  activeLine,
  bookInfo,
  headIndex,
  idle,
  row,
  taskFor,
  type ChapterRow,
  type Line,
} from './repository.js'
import { plan, writerContext, type Intent } from './context.js'
import { getModel } from './profiles.js'
import { research } from './research.js'
import { writeProse } from './prose.js'

type Cache = {
  key: string
  profile?: string
  forward?: (piece: string) => void
  finished?: Promise<void>
  id: string
  controller: AbortController
  chapter: string
  status: 'working' | 'ready' | 'failed'
  error?: string
  sheet?: Beat
  content: string
  snapshot?: Snapshot
}
const cache = new Map<string, Cache>()
function key(line: Line, c: ChapterRow) {
  return json([line.id, line.head_chapter_id, bookInfo(line.book_id).updated_at, c.id, c.updated_at])
}
function status(id: string) {
  const cached = cache.get(id)
  if (!cached) return { status: 'idle' }
  const line = activeLine(id)
  const c = one<{ id: string }>('SELECT id FROM chapters WHERE id=? AND branch_id=?', cached.chapter, line.id)
  if (!c || key(line, row(c.id)) !== cached.key) {
    dropPrefetch(id)
    return { status: 'idle' }
  }
  return { status: cached.status, id: cached.id, chapter: cached.chapter, error: cached.error }
}
export function dropPrefetch(bookId: string) {
  const value = cache.get(bookId)
  if (value) {
    cache.delete(bookId)
    value.controller.abort()
  }
}
async function draft(line: Line, c: ChapterRow, item: Cache) {
  const signal = item.controller.signal
  try {
    const intent = Generation.parse({})
    const book = bookInfo(line.book_id)
    const sheet = await plan(line, c, intent, signal)
    signal.throwIfAborted()
    const model = getModel('writer')
    const refs = await research(
      model,
      [sheet.chapter_title, sheet.scene_opening, sheet.core_conflict, ...sheet.beats].join('\n'),
      signal,
    )
    signal.throwIfAborted()
    const snapshot = writerContext(model, book, line, c, sheet, intent, refs)
    item.sheet = sheet
    item.snapshot = { ...snapshot, attempts: 1 }
    item.profile = writerSettings(model)
    const usage = await writeProse(
      model,
      item.snapshot,
      book.target_chapter_words,
      c.content,
      signal,
      (piece) => {
        item.content += piece
        item.forward?.(piece)
      },
      (content) => writerContext(model, book, line, { ...c, content }, sheet, intent, refs),
    )
    signal.throwIfAborted()
    item.snapshot.usage = usage
    item.status = 'ready'
  } catch (e) {
    if (!signal.aborted) {
      item.status = 'failed'
      item.error = errText(e)
    }
  }
}
function writerSettings(model: ReturnType<typeof getModel>) {
  return json([
    model.id,
    model.base_url,
    model.model_name,
    model.temperature,
    model.top_p,
    model.context_limit,
    model.max_tokens,
    model.reasoning_effort,
    model.reasoning_protocol,
    model.web_search,
  ])
}
export type Handoff = (receive: (text: string) => void, signal: AbortSignal) => Promise<Snapshot>
export function adoptPrefetch(line: Line, c: ChapterRow, intent: Intent): boolean | Handoff {
  const item = cache.get(line.book_id)
  if (!item) return false
  if (
    intent.hint ||
    intent.interventionText ||
    item.key !== key(line, c) ||
    !item.sheet ||
    !item.snapshot ||
    item.status === 'failed'
  )
    return false
  const saved = item.snapshot
  // A template, model or style change may have invalidated the in-memory draft.
  const model = getModel('writer')
  const fresh = writerContext(model, bookInfo(line.book_id), line, c, item.sheet, intent, saved.research)
  if (item.profile !== writerSettings(model) || json(fresh.messages) !== json(saved.messages)) return false
  update(
    'chapters',
    {
      title: chapterName(item.sheet.chapter_title),
      beat_sheet_json: json(item.sheet),
      content: item.content,
      word_count: countWords(item.content),
      prompt_snapshot_json: json(saved),
      token_usage_json: json(saved.usage || {}),
      updated_at: now(),
    },
    'id=?',
    c.id,
  )
  cache.delete(line.book_id)
  if (item.status === 'ready') return true
  // Attach the real-time reader to the already open upstream stream. The prefix
  // is in SQLite by now, so forward only the pieces that have yet to arrive.
  return async (receive, signal) => {
    item.forward = receive
    const cancel = () => item.controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await item.finished
      signal.throwIfAborted()
      check(item.status === 'ready', item.error || '预生成提前中断', 502)
      return saved
    } finally {
      signal.removeEventListener('abort', cancel)
      item.forward = undefined
    }
  }
}
export const prefetch: Router = Router()
prefetch.get('/books/:id/prefetch', (req, res) => {
  res.json(status(req.params.id))
})
prefetch.delete('/books/:id/prefetch', (req, res) => {
  dropPrefetch(req.params.id)
  res.json({ status: 'idle' })
})
prefetch.post('/books/:id/prefetch', (req, res) => {
  const id = req.params.id,
    line = activeLine(id),
    intent = Generation.parse(req.body)
  idle(id)
  check(bookInfo(id).auto_prefetch_enabled, '尚未开启静默预生成')
  check(
    line.head_chapter_id &&
      intent.expectedHeadId === line.head_chapter_id &&
      intent.expectedBranchId === line.id,
    '最新章节或时间线已变化',
    409,
  )
  const found = one<{ id: string }>(
    "SELECT id FROM chapters WHERE branch_id=? AND chapter_index=? AND status='planned'",
    line.id,
    headIndex(line) + 1,
  )
  if (!found || taskFor(id)) {
    res.json({ status: 'idle' })
    return
  }
  const existing = status(id)
  if (existing.status === 'working' || existing.status === 'ready') {
    res.json(existing)
    return
  }
  getModel('writer')
  getModel('planner')
  const c = row(found.id)
  const item: Cache = {
    key: key(line, c),
    id: uid(),
    controller: new AbortController(),
    chapter: c.id,
    status: 'working',
    content: '',
  }
  cache.set(id, item)
  item.finished = draft(line, c, item)
  const expiry = setTimeout(
    () => {
      if (cache.get(id) === item) dropPrefetch(id)
    },
    1000 * 60 * 45,
  )
  expiry.unref()
  res.status(202).json(status(id))
})
