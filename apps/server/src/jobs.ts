import { thawWorld } from './snapshots.js'
import { adoptPrefetch, dropPrefetch, type Handoff } from './prefetch.js'
import { Router, type Response } from 'express'
import {
  Research,
  Generation,
  chapterName,
  countWords,
  type Snapshot,
  type StreamEvent,
  type Task,
} from '@weiwan/shared'
import { check, errText, json, now, parse, uid } from './config.js'
import { atomic, insert, one, update, run } from './db.js'
import {
  activeChapter,
  activeLine,
  bookInfo,
  createChapter,
  headIndex,
  idle,
  lineById,
  options,
  row,
  volumes,
  freezeLine,
  type ChapterRow,
  type Line,
} from './repository.js'
import { research } from './research.js'
import { writeProse } from './prose.js'
import { getModel } from './profiles.js'
import { plan, writerContext, type Intent } from './context.js'
import { maintain, volumeFor, isMaintenanceWarning, pending } from './rolling.js'
import { extract, applyArchive } from './archive.js'

type Live = {
  handoff?: Handoff
  task: Task
  controller: AbortController
  listeners: Set<Response>
  chapterId: string
  bookId: string
  branchId: string
  content: string
}
const running = new Map<string, Live>()
const encode = (event: StreamEvent) => 'data: ' + json(event) + '\n\n'
function broadcast(job: Live, event: StreamEvent) {
  const data = encode(event)
  for (const client of job.listeners) if (!client.destroyed && !client.writableEnded) client.write(data)
}
function subscribe(job: Live, res: Response) {
  res.status(200)
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  })
  res.flushHeaders()
  const c = row(job.chapterId)
  res.write(
    encode({
      type: 'ready',
      chapter_id: c.id,
      branch_id: job.branchId,
      branch_name: lineById(job.branchId).name,
      content: job.content,
      title: c.title,
      chapter_index: c.chapter_index,
    }),
  )
  res.write(encode({ type: 'stage', chapter_id: c.id, task_id: job.task.id, stage: job.task.stage }))
  job.listeners.add(res)
  const heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n')
  }, 12000)
  res.once('close', () => {
    clearInterval(heartbeat)
    job.listeners.delete(res)
  })
}
function stage(job: Live, name: string) {
  job.task.stage = name
  update('tasks', { stage: name, updated_at: now() }, 'id=?', job.task.id)
  broadcast(job, { type: 'stage', stage: name, chapter_id: job.chapterId, task_id: job.task.id })
}
function announce(job: Live, c: ChapterRow) {
  broadcast(job, {
    type: 'ready',
    chapter_id: c.id,
    branch_id: job.branchId,
    branch_name: lineById(job.branchId).name,
    chapter_index: c.chapter_index,
    title: c.title,
    content: job.content,
  })
}
function flush(job: Live) {
  update(
    'chapters',
    { content: job.content, word_count: countWords(job.content), updated_at: now() },
    'id=?',
    job.chapterId,
  )
}
async function execute(job: Live, archiveOnly: boolean) {
  const {
    chapterId: id,
    controller: { signal },
  } = job
  const repair = job.task.kind === 'maintenance'
  let archiving = archiveOnly,
    committed = repair
  let lastWrite = 0
  try {
    const book = bookInfo(job.bookId),
      line = lineById(job.branchId)
    let c = row(id)
    const intention = parse<Intent>(c.request_json)
    function receive(piece: string) {
      job.content += piece
      if (Date.now() - lastWrite > 80) {
        flush(job)
        lastWrite = Date.now()
      }
      broadcast(job, { type: 'text', text: piece })
    }
    if (repair) {
      const retryOutline = parse<string[]>(c.warnings_json).some((v) => v.startsWith('后续大纲待补充'))
      await maintain(line.id, c.id, retryOutline ? intention : Generation.parse({}), signal, (name) =>
        stage(job, name),
      )
      update('tasks', { stage: '已完成', status: 'done', updated_at: now() }, 'id=?', job.task.id)
      broadcast(job, { type: 'finished', chapter_id: id })
      return
    }
    if (job.handoff) {
      stage(job, '正在接续预生成正文')
      const snapshot = await job.handoff(receive, signal)
      flush(job)
      signal.throwIfAborted()
      update(
        'chapters',
        {
          status: 'archiving',
          prompt_snapshot_json: json(snapshot),
          token_usage_json: json(snapshot.usage || {}),
          updated_at: now(),
        },
        'id=?',
        id,
      )
      archiving = true
    } else if (!archiveOnly) {
      const sheet = await plan(line, c, intention, signal)
      signal.throwIfAborted()
      stage(job, '正在组装记忆')
      const writer = getModel('writer')
      const title = chapterName(sheet.chapter_title)
      const previous = parse<Partial<Snapshot>>(c.prompt_snapshot_json)
      const prior = intention.prepared ? Research.safeParse(previous.research).data : undefined
      const reuse = prior?.engine === writer.web_search && prior.status === 'found'
      if (!reuse && writer.web_search !== 'off') stage(job, '正在查阅本章资料')
      const refs = reuse
        ? prior
        : await research(
            writer,
            [
              intention.interventionText,
              intention.hint,
              sheet.chapter_title,
              sheet.scene_opening,
              sheet.core_conflict,
              ...sheet.beats,
            ]
              .filter(Boolean)
              .join('\n'),
            signal,
            intention.interventionText,
          )
      signal.throwIfAborted()
      const snapshot = writerContext(writer, book, line, c, sheet, intention, refs)
      snapshot.attempts = (previous.attempts || 0) + 1
      update(
        'chapters',
        {
          title,
          beat_sheet_json: json(sheet),
          prompt_snapshot_json: json(snapshot),
          request_json: json({ ...intention, prepared: true }),
          updated_at: now(),
        },
        'id=?',
        id,
      )
      c = row(id)
      announce(job, c)
      stage(job, '正在执笔创作')
      const usage = await writeProse(
        writer,
        snapshot,
        book.target_chapter_words,
        c.content,
        signal,
        receive,
        (content) => {
          flush(job)
          stage(
            job,
            '已写 ' + countWords(content) + ' 字 · 目标 ' + book.target_chapter_words + ' 字，正在续写',
          )
          return writerContext(writer, book, line, { ...c, content }, sheet, intention, refs)
        },
      )
      flush(job)
      signal.throwIfAborted()
      snapshot.usage = usage
      update(
        'chapters',
        {
          status: 'archiving',
          prompt_snapshot_json: json(snapshot),
          token_usage_json: json(usage || {}),
          updated_at: now(),
        },
        'id=?',
        id,
      )
      archiving = true
    }
    stage(job, '正在归档本章记忆')
    c = row(id)
    const data = await extract(line, c, signal)
    signal.throwIfAborted()
    applyArchive(line, c, book, intention, data)
    committed = true
    await maintain(line.id, c.id, intention, signal, (name) => stage(job, name))
    update('tasks', { stage: '已完成', status: 'done', updated_at: now() }, 'id=?', job.task.id)
    broadcast(job, { type: 'finished', chapter_id: id })
  } catch (e) {
    const stopped = signal.aborted
    const message = stopped
      ? archiving
        ? '已停止归档，正文已保存，可单独重试归档'
        : '已停止生成，进度已保存'
      : errText(e)
    atomic(() => {
      if (!committed) {
        flush(job)
        update(
          'chapters',
          {
            status: archiving ? 'archive_failed' : stopped ? 'paused' : 'failed',
            error: message,
            updated_at: now(),
          },
          'id=?',
          id,
        )
      }
      update(
        'tasks',
        { status: stopped ? 'cancelled' : 'failed', error: message, updated_at: now() },
        'id=?',
        job.task.id,
      )
    })
    broadcast(job, { type: 'failure', message, chapter_id: id })
  } finally {
    running.delete(job.task.id)
    for (const client of job.listeners) client.end()
  }
}
export function validateModels(archiveOnly = false) {
  getModel('archivist')
  if (!archiveOnly) {
    getModel('writer')
    getModel('planner')
  }
}
function createJob(line: Line, c: ChapterRow, kind: string, archiveOnly = false) {
  const time = now(),
    task: Task = {
      id: uid(),
      chapter_id: c.id,
      stage:
        kind === 'maintenance'
          ? '正在补充后续规划'
          : archiveOnly
            ? '正在归档本章记忆'
            : kind === 'adopt'
              ? '正在接续预生成正文'
              : '正在规划本章细纲',
      kind,
      status: 'running',
    }
  insert('tasks', { ...task, book_id: line.book_id, branch_id: line.id, created_at: time, updated_at: time })
  return {
    task,
    controller: new AbortController(),
    listeners: new Set<Response>(),
    chapterId: c.id,
    bookId: line.book_id,
    branchId: line.id,
    content: c.content,
  }
}
export function prepare(line: Line, c: ChapterRow, intention: Intent, kind: string, archiveOnly = false) {
  const job = createJob(line, c, kind, archiveOnly),
    time = now()
  update(
    'chapters',
    {
      parent_chapter_id: line.head_chapter_id,
      status: archiveOnly ? 'archiving' : 'generating',
      request_json: json(intention),
      before_json: c.before_json || freezeLine(line),
      updated_at: time,
      error: '',
    },
    'id=?',
    c.id,
  )
  if (kind !== 'resume' && kind !== 'retry_archive' && (intention.interventionText || intention.hint)) {
    insert('interventions', {
      id: uid(),
      book_id: line.book_id,
      branch_id: line.id,
      chapter_id: c.id,
      scope: intention.scope,
      instruction: intention.interventionText || intention.hint,
      selected_excerpt: intention.selectedExcerpt || null,
      status: 'pending',
      created_at: time,
    })
  }
  return job
}
export function launch(job: Live, res: Response, archiveOnly = false) {
  dropPrefetch(job.bookId)
  running.set(job.task.id, job)
  subscribe(job, res)
  void execute(job, archiveOnly)
}
function nextChapter(bookId: string, intent: Intent) {
  const line = activeLine(bookId)
  idle(bookId)
  validateModels()
  if (intent.expectedBranchId) check(intent.expectedBranchId === line.id, '时间线已切换，请重新打开本书', 409)
  if (intent.expectedHeadId !== undefined)
    check(intent.expectedHeadId === line.head_chapter_id, '章节已经更新，请刷新后再试', 409)
  const index = headIndex(line) + 1
  check(!intent.prefetch, '请使用静默预生成入口')
  if (intent.branchOptionId) {
    const opt = options(line.id, line.head_chapter_id || '').find((o) => o.id === intent.branchOptionId)
    check(opt, '所选走向已过期，请重新选择', 409)
    intent.hint = [opt.title, opt.teaser, opt.planner_hint].join(' · ')
  }
  const found = one<{ id: string; status: string }>(
    'SELECT id,status FROM chapters WHERE branch_id=? AND chapter_index=?',
    line.id,
    index,
  )
  check(!found || found.status === 'planned', '仍有未完成章节，请先续写或重试归档', 409)
  const v = volumeFor(volumes(line.id), index)
  const id = found?.id || createChapter(line, index, v.id, null)
  const cached = adoptPrefetch(line, row(id), intent)
  if (cached) intent.prepared = true
  const job: Live = prepare(
    line,
    row(id),
    intent,
    cached === true ? 'cached' : cached ? 'adopt' : 'next',
    cached === true,
  )
  if (typeof cached === 'function') job.handoff = cached
  return job
}
export const jobs: Router = Router()
jobs.post('/books/:id/chapters/next/stream', (req, res) => {
  const intent = Generation.parse(req.body)
  check(intent.scope !== 'paragraph_fork', '段落分叉请使用选段入口')
  const job = atomic(() => nextChapter(req.params.id, intent))
  launch(job, res, job.task.kind === 'cached')
})
jobs.post('/chapters/:id/maintenance/stream', (req, res) => {
  const { line, c } = activeChapter(req.params.id)
  idle(c.book_id)
  check(
    c.status === 'completed' && c.branch_id === line.id && line.head_chapter_id === c.id,
    '请在当前时间线最新完成的章节操作',
    409,
  )
  check(
    !one("SELECT 1 FROM chapters WHERE branch_id=? AND status NOT IN ('planned','completed')", line.id),
    '请先处理未完成的草稿',
    409,
  )
  check(
    !pending(line.id).length || parse<string[]>(c.warnings_json).some(isMaintenanceWarning),
    '本章后续规划已完整',
    409,
  )
  const job = atomic(() => createJob(line, c, 'maintenance'))
  launch(job, res)
})
jobs.post('/chapters/:id/resume/stream', (req, res) => {
  const { c, line } = activeChapter(req.params.id)
  idle(c.book_id)
  check(
    c.branch_id === line.id &&
      ['paused', 'failed', 'archive_failed'].includes(c.status) &&
      c.chapter_index === headIndex(line) + 1,
    '当前章节无需续写',
    409,
  )
  const archiveOnly = c.status === 'archive_failed'
  validateModels(archiveOnly)
  const job = atomic(() =>
    prepare(line, c, parse<Intent>(c.request_json), archiveOnly ? 'retry_archive' : 'resume', archiveOnly),
  )
  launch(job, res, archiveOnly)
})
jobs.post('/tasks/:id/stop', (req, res) => {
  const job = running.get(req.params.id)
  check(job, '本次生成已结束', 409)
  job.controller.abort()
  res.json({ ok: true })
})
jobs.get('/tasks/:id/stream', (req, res) => {
  const job = running.get(req.params.id)
  check(job, '本次生成已结束', 409)
  subscribe(job, res)
})
jobs.get('/chapters/:id/context-snapshot', (req, res) => {
  const { c } = activeChapter(req.params.id)
  res.json(parse(c.prompt_snapshot_json))
})
jobs.post('/chapters/:id/discard', (req, res) => {
  const { line, c } = activeChapter(req.params.id)
  idle(c.book_id)
  check(
    line.id === c.branch_id && ['paused', 'failed', 'archive_failed'].includes(c.status),
    '只能放弃未完成的草稿',
    409,
  )
  atomic(() => {
    run("DELETE FROM interventions WHERE chapter_id=? AND status='pending'", c.id)
    const saved = c.before_json
      ? thawWorld(c.book_id, c.before_json).plans?.find((p) => p.chapter_index === c.chapter_index)
      : undefined
    const sheet = saved?.beat_sheet ?? null
    update(
      'chapters',
      {
        title: sheet?.chapter_title || '待编剧',
        beat_sheet_json: json(sheet),
        status: 'planned',
        content: '',
        word_count: 0,
        request_json: '{}',
        before_json: '',
        prompt_snapshot_json: '{}',
        token_usage_json: '{}',
        error: '',
        updated_at: now(),
      },
      'id=?',
      c.id,
    )
  })
  res.json({ ok: true })
})
