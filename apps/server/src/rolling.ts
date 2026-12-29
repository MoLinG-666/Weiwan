import { narration, Beat, chapterName, z, type Volume } from '@weiwan/shared'
import { atomic, insert, many, must, run, template, update } from './db.js'
import { errText, json, now, uid, parse, check } from './config.js'
import {
  bookInfo,
  type Line,
  type ChapterRow,
  goals,
  listLore,
  volumes,
  saveWorld,
  historySql,
  createChapter,
  createVolume,
  lineById,
  digests,
  row,
} from './repository.js'
import { tail, recentText, type Intent } from './context.js'
import { render } from './templates.js'
import { getModel } from './profiles.js'
import { structured } from './llm.js'

type Planned = {
  chapter_index: number
  id: string
  beat_sheet_json: string
  volume_id: string
  title: string
}
const nextVolume = z.object({
  title: z.string().trim().min(1).max(500),
  outline: z.string().trim().min(1).max(60000),
  end_chapter: z.number().int().positive(),
})
const schema = z.object({
  future_outlines: z
    .array(
      z.object({ volume_index: z.number().int().positive(), outline: z.string().trim().min(1).max(60000) }),
    )
    .optional()
    .default([]),
  chapters: z.array(Beat).max(3),
  new_volume: nextVolume.nullable().optional(),
  updated_outline: z.string().max(60000).optional().nullable(),
})
export function digestWindows(index: number, prior: { start_chapter: number; end_chapter: number }[]) {
  if (index <= 20) return []
  const end = index - 12
  const windows: { from: number; to: number }[] = []
  for (let start = 1; start <= end; start += 10) {
    const previous = prior.find((x) => x.start_chapter === start)?.end_chapter ?? start - 1
    const to = Math.min(start + 9, end)
    if (to > previous && (to === start + 9 || to - previous > 3)) windows.push({ from: start, to })
  }
  return windows
}
async function compress(line: Line, c: ChapterRow, signal: AbortSignal) {
  const windows = digestWindows(c.chapter_index, digests(line.id))
  for (const { from, to } of windows) {
    signal.throwIfAborted()
    const source = many<{ chapter_index: number; summary: string }>(
      historySql +
        ' SELECT chapter_index,summary FROM chapters WHERE id IN (SELECT id FROM history) AND chapter_index BETWEEN ? AND ? ORDER BY chapter_index',
      line.head_chapter_id,
      from,
      to,
    )
    check(source.length === to - from + 1, '本段章节不完整，跳过大事记生成')
    const prompt = render(template('digest'), {
      summaries: source.map((x) => x.chapter_index + '. ' + x.summary).join('\n'),
    })
    const data = await structured(
      getModel('archivist'),
      prompt,
      z.object({ summary: z.string().trim().min(1).max(6000) }),
      signal,
    )
    signal.throwIfAborted()
    atomic(() => {
      run(
        'INSERT INTO digests(id,branch_id,start_chapter,end_chapter,summary,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(branch_id,start_chapter) DO UPDATE SET end_chapter=excluded.end_chapter,summary=excluded.summary,created_at=excluded.created_at',
        uid(),
        line.id,
        from,
        to,
        data.summary,
        now(),
      )
      saveWorld(line)
    })
  }
}
function audit(
  line: Line,
  c: ChapterRow,
  type: 'volume' | 'chapter',
  id: string,
  before: unknown,
  after: unknown,
  action: string,
) {
  insert('memory_audit_logs', {
    id: uid(),
    batch_id: uid(),
    book_id: line.book_id,
    branch_id: line.id,
    chapter_id: c.id,
    target_type: type,
    target_id: id,
    action,
    before_json: before ? json(before) : null,
    after_json: json(after),
    created_at: now(),
  })
}
export function volumeFor(vs: Volume[], index: number) {
  return vs.find((v) => v.start_chapter <= index && v.end_chapter >= index) ?? vs.at(-1)!
}
export function pending(branch: string) {
  return many<Planned>(
    "SELECT id,chapter_index,volume_id,beat_sheet_json,title FROM chapters WHERE branch_id=? AND status='planned' ORDER BY chapter_index",
    branch,
  )
}
export function outlineNeeds(line: Line, c: ChapterRow, request: Intent) {
  const vs = volumes(line.id),
    waiting = pending(line.id)
  const global = request.scope === 'global_arc' && !!request.interventionText
  const replan = !!(request.hint || request.interventionText || request.operation)
  const newVol = c.chapter_index >= vs.at(-1)!.end_chapter - 1
  const count = replan ? Math.min(3, Math.max(waiting.length, 2)) : waiting.length === 0 ? 3 : newVol ? 3 : 0
  return { vs, waiting, global, replan, newVol, count }
}
async function extend(line: Line, c: ChapterRow, request: Intent, signal: AbortSignal) {
  const { vs, waiting, global, replan, newVol, count } = outlineNeeds(line, c, request)
  const current = volumeFor(vs, c.chapter_index)
  if (count === 0 && !newVol && !global) return
  const future = vs.filter((v) => v.volume_index > current.volume_index)
  const nextIndices = Array.from({ length: count }, (_, i) => c.chapter_index + i + 1)
  const material = {
    总纲: line.master_outline,
    最近大事记: digests(line.id).slice(-3),
    当前卷: current,
    后续卷: future,
    需同步调整后续卷纲: global && future.length > 0,
    近期剧情: recentText(line, 8),
    上文落点: tail(c.content, 740),
    伏笔: listLore(line.id)
      .filter((x) => x.status === 'active' && x.category === 'foreshadowing')
      .map((l) => [l.name, l.static_profile])
      .slice(-40),
    长期目标: goals(line.id).map((x) => x.instruction),
    需要新卷: newVol,
    需重排当前卷: global,
    预计下一卷开始于: vs.at(-1)!.end_chapter + 1,
    请按顺序生成这些章的草纲: nextIndices,
    严格返回章数: count,
    现有草纲参考: waiting.map((x) => [x.chapter_index, parse(x.beat_sheet_json)]),
    补充: replan ? '剧情已改变，按照最新事实修正未写内容。' : '已有未写草纲应保持原意。',
  }
  const prompt =
    render(template('rolling'), { context: json(material) }) +
    '\n' +
    narration(bookInfo(line.book_id).pov_mode, 'plan')
  const plan = await structured(
    getModel('planner'),
    prompt,
    schema.superRefine((value, ctx) => {
      if (value.chapters.length !== count)
        ctx.addIssue({ code: 'custom', message: '需要恰好 ' + count + ' 章草纲' })
      if (newVol && (!value.new_volume || value.new_volume.end_chapter <= vs.at(-1)!.end_chapter))
        ctx.addIssue({ code: 'custom', message: '缺少新卷或结束章号不正确' })
      if (global && future.some((v) => !value.future_outlines.some((p) => p.volume_index === v.volume_index)))
        ctx.addIssue({ code: 'custom', message: '请同步更新后续各卷的 future_outlines' })
      if (global && !value.updated_outline?.trim())
        ctx.addIssue({ code: 'custom', message: '请同步更新当前卷纲' })
    }),
    signal,
  )
  signal.throwIfAborted()
  atomic(() => {
    if (global && plan.updated_outline) {
      const outline = plan.updated_outline.trim()
      update('volumes', { outline, updated_at: now() }, 'id=?', current.id)
      audit(
        line,
        c,
        'volume',
        current.id,
        { title: current.title, outline: current.outline },
        { title: current.title, outline },
        'update',
      )
    }
    if (global)
      for (const v of future) {
        const revised = plan.future_outlines.find((f) => f.volume_index === v.volume_index)
        if (!revised || v.outline === revised.outline) continue
        update(
          'volumes',
          { outline: revised.outline, updated_at: now() },
          'id=? AND branch_id=?',
          v.id,
          line.id,
        )
        audit(
          line,
          c,
          'volume',
          v.id,
          { title: v.title, outline: v.outline },
          { title: v.title, outline: revised.outline },
          'update',
        )
      }
    if (newVol && plan.new_volume) {
      const last = vs.at(-1)!
      const vol = {
        ...plan.new_volume,
        start_chapter: last.end_chapter + 1,
        volume_index: last.volume_index + 1,
        status: 'planning' as const,
      }
      const id = createVolume(line, vol)
      audit(line, c, 'volume', id, null, vol, 'create')
    }
    const all = volumes(line.id)
    for (const [i, b] of plan.chapters.entries()) {
      const index = nextIndices[i]
      const found = waiting.find((x) => x.chapter_index === index)
      const volume = volumeFor(all, index)
      b.chapter_title = chapterName(b.chapter_title)
      if (found) {
        if (!replan) continue
        const changes = { title: b.chapter_title, beat_sheet_json: json(b), volume_id: volume.id }
        update('chapters', changes, 'id=? AND branch_id=?', found.id, line.id)
        audit(
          line,
          c,
          'chapter',
          found.id,
          { title: found.title, beat_sheet_json: found.beat_sheet_json, volume_id: found.volume_id },
          changes,
          'update',
        )
      } else {
        const id = createChapter(line, index, volume.id, b)
        audit(
          line,
          c,
          'chapter',
          id,
          null,
          { title: b.chapter_title, beat_sheet_json: json(b), volume_id: volume.id },
          'create',
        )
      }
    }
    saveWorld(line)
  })
}
export function updateVolumes(line: Line, index: number) {
  const vs = volumes(line.id)
  for (const v of vs) {
    const status =
      index >= v.end_chapter ? 'completed' : index + 1 >= v.start_chapter ? 'ongoing' : 'planning'
    if (v.status !== status) update('volumes', { status, updated_at: now() }, 'id=?', v.id)
  }
}
export async function maintain(
  id: string,
  chapterId: string,
  request: Intent,
  signal: AbortSignal,
  stage: (s: string) => void,
) {
  const line = lineById(id),
    c = row(chapterId)
  const warnings: string[] = []
  if (digestWindows(c.chapter_index, digests(line.id)).length) {
    stage('正在整理阶段大事记')
    try {
      await compress(line, c, signal)
    } catch (e) {
      warnings.push('阶段大事记待补充 · ' + errText(e))
    }
  }
  atomic(() => {
    updateVolumes(line, c.chapter_index)
    saveWorld(line)
  })
  const need = outlineNeeds(line, c, request)
  if (need.count || need.newVol || need.global) {
    stage(need.newVol ? '正在筹划下一卷' : '正在规划后续章节')
    try {
      await extend(line, c, request, signal)
    } catch (e) {
      warnings.push('后续大纲待补充 · ' + errText(e))
    }
  }
  const current = must<{ warnings_json: string }>('SELECT warnings_json FROM chapters WHERE id=?', chapterId)
  const unrelated = parse<string[]>(current.warnings_json).filter((s) => !isMaintenanceWarning(s))
  update('chapters', { warnings_json: json([...unrelated, ...warnings]) }, 'id=?', chapterId)
}
export const isMaintenanceWarning = (s: string) =>
  s.startsWith('后续大纲待补充 · ') || s.startsWith('阶段大事记待补充 · ')
