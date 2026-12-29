import { progressPrompt } from './prose.js'
import {
  narration,
  thinkingProtocol,
  type Research,
  Beat,
  type Book,
  type Lore,
  type Snapshot,
  type Generation,
  countWords,
} from '@weiwan/shared'
import { many, setting, template } from './db.js'
import {
  type ChapterRow,
  type Line,
  bookInfo,
  listLore,
  volumes,
  goals,
  row,
  historySql,
  digests,
} from './repository.js'
import { check, json, now, parse } from './config.js'
import { structured, estimate, type Message } from './llm.js'
import { getModel, type Model } from './profiles.js'
import { excerpts, researchGuard } from './research.js'
import { render } from './templates.js'

export type Intent = Generation & {
  hint?: string
  prefix?: string
  original?: string
  operation?: string
  sourceId?: string
  selectedExcerpt?: string
  prepared?: boolean
}
export const systemBans = [
  '不由得',
  '一丝不易察觉的',
  '嘴角勾起一抹弧度',
  '眼神微眯',
  '空气仿佛凝固了',
  '深吸一口气',
  '总而言之',
  '值得一提的是',
]
export function bans(book: Book) {
  return [...new Set([...book.banned_phrases, ...parse<string[]>(setting('banned_phrases', '[]'))])]
}
export function tail(s: string, length = 2000) {
  return Array.from(s).slice(-length).join('')
}
export function recent(line: Line, n = 15) {
  return many<{ chapter_index: number; title: string; summary: string; timeline_marker: string }>(
    historySql +
      ` SELECT chapter_index,title,summary,timeline_marker FROM chapters WHERE id IN (SELECT id FROM history) ORDER BY chapter_index DESC LIMIT ?`,
    line.head_chapter_id,
    n,
  ).reverse()
}
export function recentText(line: Line, n = 15) {
  return recent(line, n)
    .map((s) => '第' + s.chapter_index + '章 · ' + s.title + ' (' + s.timeline_marker + ') ' + s.summary)
    .join('\n')
}
function lower(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/\s/g, '')
}
export function trigger(lore: Lore[], scan: string, featured: string[]) {
  const source = lower(scan),
    names = featured.map(lower)
  return lore
    .flatMap((entry) => {
      if (entry.status === 'archived') return []
      const person =
        entry.category === 'character' &&
        [entry.name, ...entry.aliases].some((s) => names.some((n) => n === lower(s) || n.includes(lower(s))))
      const match = [entry.name, ...entry.aliases, ...entry.keywords].find(
        (s) => s.trim() && source.includes(lower(s)),
      )
      const reason = person
        ? '出场角色'
        : entry.user_locked && entry.always_include
          ? '锁定且常驻'
          : entry.always_include
            ? '常驻设定'
            : match
              ? '命中「' + match + '」'
              : entry.category === 'foreshadowing' && entry.status === 'active'
                ? '待回收伏笔'
                : ''
      return reason ? [{ entry, reason, rank: person ? 0 : entry.always_include ? 1 : match ? 2 : 3 }] : []
    })
    .sort((a, b) => a.rank - b.rank)
}
function describe(l: Lore) {
  return [
    l.name + (l.aliases.length ? '（' + l.aliases.join('、') + '）' : '') + (l.user_locked ? '【锁定】' : ''),
    l.static_profile,
    l.dynamic_state,
    l.knowledge.length ? '本人已获知：' + l.knowledge.slice(-16).join('；') : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
function macros(line: Line, c: ChapterRow) {
  const volume = volumes(line.id).find((v) => v.id === c.volume_id)
  return '总纲：' + line.master_outline + '\n本卷：' + volume?.title + '\n' + volume?.outline
}
function directions(line: Line, request: Intent) {
  return [
    request.hint && '已选剧情：' + request.hint,
    request.interventionText,
    ...goals(line.id).map((g) => '长期方向：' + g.instruction),
  ]
    .filter(Boolean)
    .join('\n')
}
export function previous(line: Line) {
  return line.head_chapter_id ? row(line.head_chapter_id).content : ''
}
export async function plan(line: Line, c: ChapterRow, request: Intent, signal: AbortSignal) {
  const sheet = parse<Beat | null>(c.beat_sheet_json)
  // Long-term goals are already part of rolling outlines and the writer's P0
  // instructions. Preserve an existing (possibly hand-edited) beat sheet.
  if (sheet && (request.prepared || (!request.interventionText && !request.hint && !request.operation)))
    return sheet
  const planner = getModel('planner')
  const last = tail(c.content || previous(line))
  const lore = listLore(line.id).filter((l) => l.status === 'active')
  const focus = trigger(
    lore,
    [last, request.interventionText, request.hint, json(sheet)].join('\n'),
    sheet?.featured_characters || [],
  )
  const sorted = [...new Set([...focus.map((x) => x.entry), ...lore])]
  const cast = sorted
    .filter((l) => l.category === 'character')
    .map(describe)
    .join('\n')
  const clues = sorted
    .filter((l) => l.category === 'foreshadowing')
    .map(describe)
    .join('\n')
  const materials: Part[] = []
  function include(key: string, priority: number, content: string, trim?: Part['trim']) {
    materials.push({ key, name: key, priority, content, trim, original_tokens: estimate(content) })
  }
  include('active_characters', 1, cast, 'lines')
  include('previous_chapter_tail', 1, last, 'tail')
  include('active_foreshadowing', 2, clues, 'lines')
  include('recent_summaries', 2, recentText(line, 12), 'lastLines')
  include('macro_outlines', 3, macros(line, c))
  include('original', 2, request.original || '', 'tail')
  const base = template('beat_sheet') + '\n' + narration(bookInfo(line.book_id).pov_mode, 'plan')
  const compose = (): Message[] => {
    const vars = Object.fromEntries(materials.map((p) => [p.key, p.content]))
    return [
      {
        role: 'user',
        content: render(base, {
          ...vars,
          reader_intervention:
            [request.hint, request.interventionText].filter(Boolean).join('\n') || '自主推进',
          global_interventions: goals(line.id)
            .map((g) => g.instruction)
            .join('\n'),
          chapter_brief:
            '第' +
            c.chapter_index +
            '章。标题只写章名，不加章节序号。' +
            (sheet ? json(sheet) : '') +
            (vars.original
              ? '\n以下为被重写的旧版，仅作修订参考，不属于已经发生的事实。\n' + vars.original
              : ''),
        }),
      },
    ]
  }
  const bounded = budgetMessages(
    materials,
    { ...planner, context_limit: planner.context_limit - 96 },
    compose,
  )
  return structured(planner, bounded.messages[0].content, Beat, signal)
}
type Part = {
  name: string
  priority: number
  key: string
  content: string
  original_tokens: number
  trim?: 'head' | 'tail' | 'lines' | 'lastLines'
}
function trimTo(part: Part, limit: number) {
  if (limit <= 0) return ''
  const byLine = part.trim === 'lines' || part.trim === 'lastLines'
  const fromEnd = part.trim === 'tail' || part.trim === 'lastLines'
  const values = byLine ? part.content.split('\n') : Array.from(part.content)
  let lo = 0,
    hi = values.length
  const selection = (n: number) =>
    n ? (fromEnd ? values.slice(-n) : values.slice(0, n)).join(byLine ? '\n' : '') : ''
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (estimate(selection(mid)) <= limit) lo = mid
    else hi = mid - 1
  }
  return selection(lo)
}
export function budgetMessages(parts: Part[], model: Model, compose: () => Message[]) {
  const budget = model.context_limit - model.max_tokens - 96
  const total = () => compose().reduce((n, m) => n + estimate(m.content) + 6, 0)
  for (const part of [...parts].reverse().sort((a, b) => b.priority - a.priority)) {
    const excess = total() - budget
    if (excess <= 0) break
    if (part.priority === 0) break
    part.content = trimTo(part, estimate(part.content) - excess - 3)
  }
  check(
    total() <= budget,
    '模型上下文不足以容纳必需的系统提示、章纲和读者指令，请增大窗口、缩短输入或降低最大输出',
    422,
  )
  return { messages: compose(), budget, input_estimate: total() }
}
export function writerContext(
  model: Model,
  book: Book,
  line: Line,
  c: ChapterRow,
  sheet: Beat,
  request: Intent,
  refs?: Research,
): Snapshot {
  const extending = !!c.content
  const last = c.content || previous(line),
    reader = directions(line, request)
  const matched = trigger(
    listLore(line.id),
    json(sheet) + '\n' + reader + '\n' + tail(last, 1500),
    sheet.featured_characters,
  )
  const hit = (category: 'character' | 'foreshadowing' | 'other') =>
    matched
      .filter(({ entry: e }) =>
        category === 'other' ? !['character', 'foreshadowing'].includes(e.category) : e.category === category,
      )
      .map(({ entry: e }) => describe(e) + (e.status === 'resolved' ? '【已回收】' : ''))
      .join('\n')
  const target = book.target_chapter_words
  const writing = [book.genre, book.tone_tags.join('、'), book.style_guide].filter(Boolean).join(' · ')
  const base: Record<string, string> = {
    banned_phrases: bans(book).join('、') || '无额外禁词',
    pov_mode: book.pov_mode,
    target_words: '' + target,
    style_guide: writing,
  }
  const system =
    render(template('writer_system'), base) +
    '\n' +
    narration(book.pov_mode) +
    '\n' +
    progressPrompt(target, countWords(c.content)) +
    (refs?.sources.length ? '\n' + researchGuard : '')
  let user = template('writer_user')
  const fields = new Set(Array.from(user.matchAll(/{{\s*(\w+)\s*}}/g), (m) => m[1]))
  // Mandatory content survives custom templates that accidentally omit variables.
  for (const [key, name] of [
    ['current_beat_sheet', '本章细纲'],
    ['reader_intervention', '读者要求'],
    ['target_words', '目标字数'],
    ['previous_chapter_tail', '紧接上文'],
  ]) {
    if (!fields.has(key)) {
      user += '\n' + name + '：{{' + key + '}}'
      fields.add(key)
    }
  }
  if (refs?.sources.length) fields.add('external_research')
  const parts: Part[] = []
  function part(key: string, name: string, priority: number, content: string, trim?: Part['trim']) {
    const used =
      key === 'system' ||
      key === 'continuation' ||
      fields.has(key) ||
      (['digest', 'recent', 'early'].includes(key) && fields.has('rolling_summaries'))
    if (used) parts.push({ name, priority, key, content, trim, original_tokens: estimate(content) })
  }
  part('system', '文风与视角', 0, system)
  part('current_beat_sheet', '本章细纲', 0, json(sheet))
  part(
    'reader_intervention',
    '读者要求',
    0,
    [
      reader,
      extending
        ? '本章已写 ' +
          countWords(c.content) +
          ' 字，以上末尾是本章已经保存的正文。紧接最后一个字符往下写，不重复原文，按本章进度推进情节。'
        : '',
    ]
      .filter(Boolean)
      .join('\n') || '自主推进',
  )
  part('active_characters', '出场人物', 1, hit('character'), 'lines')
  if (extending) {
    const source = Array.from(tail(last, 6000))
    part('previous_chapter_tail', '本章已写内容', 1, source.slice(0, -300).join(''), 'tail')
    part('continuation', '本章续写断点', 0, source.slice(-300).join(''))
  } else part('previous_chapter_tail', '上章末尾', 1, tail(last), 'tail')
  part('triggered_lorebook', '相关设定', 2, hit('other'), 'lines')
  part('active_foreshadowing', '伏笔账本', 2, hit('foreshadowing'), 'lines')
  const d = digests(line.id),
    end = d.at(-1)?.end_chapter || 0
  const n = Math.max(12, Math.min(15, c.chapter_index - 1 - end))
  const previousCount = c.chapter_index - 1
  const uncovered = Math.max(0, previousCount - end - n)
  part('recent', '近期摘要', 2, recentText(line, n), 'lastLines')
  // Before the first digest (or after a failed digest request), keep older
  // summaries in the elastic layer. Never drop history just because it is 16th.
  if (uncovered) {
    const prefix = recent(line, uncovered + n).slice(0, -n)
    part(
      'early',
      '待压缩的早期摘要',
      3,
      prefix.map((s) => '第' + s.chapter_index + '章 · ' + s.title + ' ' + s.summary).join('\n'),
      'lastLines',
    )
  }
  part('macro_outlines', '总纲与本卷', 3, macros(line, c))
  part(
    'digest',
    '阶段大事记',
    3,
    d.map((x) => x.start_chapter + '~' + x.end_chapter + ' 章：' + x.summary).join('\n'),
    'lastLines',
  )
  part('style_samples', '文风参考', 3, book.style_samples.join('\n\n'))
  part('external_research', '联网资料', 2, excerpts(refs), 'lines')
  const compose = (): Message[] => {
    const vars = Object.fromEntries(parts.map((p) => [p.key, p.content]))
    const rendered = render(user, {
      ...base,
      ...vars,
      previous_chapter_tail: (vars.previous_chapter_tail || '') + (vars.continuation || ''),
      rolling_summaries: [vars.digest, vars.early, vars.recent].filter(Boolean).join('\n'),
    })
    return [
      { role: 'system', content: system },
      {
        role: 'user',
        content:
          (vars.external_research ? '【联网资料】\n' + vars.external_research + '\n【本章任务】\n' : '') +
          rendered,
      },
    ]
  }
  const built = budgetMessages(parts, model, compose)
  const layers = parts.map(({ name, priority, content, original_tokens }) => ({
    name,
    priority,
    content,
    original_tokens,
    tokens: estimate(content),
  }))
  const frame = Math.max(0, built.input_estimate - layers.reduce((n, l) => n + l.tokens, 0))
  layers.push({ name: '模板与格式', priority: 0, tokens: frame, original_tokens: frame, content: writing })
  return {
    ...built,
    layers,
    research:
      refs?.sources.length && !parts.find((p) => p.key === 'external_research')?.content
        ? { ...refs, status: 'limited', note: '上下文不足，本章未使用查到的资料。' }
        : refs,
    thinking: model.reasoning_effort,
    thinking_protocol: thinkingProtocol(model.base_url, model.model_name, model.reasoning_protocol),
    model: model.model_name,
    output_limit: model.max_tokens,
    created_at: now(),
    hits: matched.map(({ entry: e, reason }) => ({ id: e.id, name: e.name, reason })),
  }
}
