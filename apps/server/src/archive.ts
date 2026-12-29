import { Archive, countWords, type Book, type Lore, type Option, type Generation } from '@weiwan/shared'
import { check, json, now, uid } from './config.js'
import { template, insert, update, run, atomic } from './db.js'
import {
  type Line,
  type ChapterRow,
  makeLore,
  listLore,
  resolveLore,
  storeLore,
  lineById,
  saveWorld,
  touch,
} from './repository.js'
import { render } from './templates.js'
import { bans, systemBans, trigger } from './context.js'
import { structured, estimate } from './llm.js'
import { getModel } from './profiles.js'

export function localReview(book: Book, content: string) {
  const detected = [...new Set([...systemBans, ...bans(book)])].filter((s) => s && content.includes(s))
  const warnings = detected.length ? ['发现禁用套话：' + detected.join('、')] : []
  const seen = new Set<string>()
  for (const paragraph of content
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length >= 35)) {
    if (seen.has(paragraph)) {
      warnings.push('存在重复段落：「' + paragraph.slice(0, 30) + '…」')
      break
    }
    seen.add(paragraph)
  }
  return warnings
}
export async function extract(line: Line, c: ChapterRow, signal: AbortSignal) {
  const model = getModel('archivist'),
    lore = listLore(line.id)
  const matches = trigger(lore, c.content, [])
  const sorted = [...new Set([...matches.map((x) => x.entry), ...lore.filter((l) => l.status === 'active')])]
  const base = template('archivist')
  const renderPrompt = (snapshot: string) =>
    render(base, { existing_lore_snapshot: snapshot, chapter_content: c.content })
  let space = model.context_limit - model.max_tokens - 160 - estimate(renderPrompt(''))
  check(space > 0, '归档模型上下文不足，请扩大模型窗口后重试归档', 422)
  const records: string[] = []
  for (const {
    id,
    category,
    name,
    aliases,
    static_profile,
    dynamic_state,
    knowledge,
    status,
    user_locked,
  } of sorted) {
    const entry = json({
      id,
      category,
      name,
      aliases,
      static_profile,
      dynamic_state,
      knowledge: knowledge.slice(-16),
      status,
      user_locked,
    })
    if (estimate(entry) + 1 > space) continue
    records.push(entry)
    space -= estimate(entry) + 1
  }
  const validated = Archive.superRefine((value, ctx) => {
    const size = countWords(value.chapter_summary)
    if (size < 150 || size > 250)
      ctx.addIssue({
        code: 'custom',
        path: ['chapter_summary'],
        message: '本次摘要 ' + size + ' 字，请严格调整至 150～250 字（含标点），只写已发生的事件。',
      })
    if (new Set(value.next_branch_options.map((o) => o.title)).size !== 3)
      ctx.addIssue({
        code: 'custom',
        path: ['next_branch_options'],
        message: '三张走向卡的标题和剧情方向必须各不相同',
      })
  })
  return structured(model, renderPrompt(records.join('\n')), validated, signal)
}
export function saveOptions(line: Line, id: string, choices: Omit<Option, 'id' | 'selected'>[]) {
  run('DELETE FROM branch_options WHERE branch_id=? AND source_chapter_id=?', line.id, id)
  for (const opt of choices) {
    insert('branch_options', {
      ...opt,
      id: uid(),
      source_chapter_id: id,
      book_id: line.book_id,
      branch_id: line.id,
      created_at: now(),
    })
  }
}
export function applyArchive(line: Line, c: ChapterRow, book: Book, request: Generation, data: Archive) {
  const batch = uid(),
    time = now()
  atomic(() => {
    const warnings = [...data.consistency_warnings, ...localReview(book, c.content)]
    const resolve = (category: Lore['category'], name: string, id?: string) =>
      resolveLore(line.id, category, name, id)
    function change(old: Lore | undefined, after: Lore, action: string) {
      if (old?.user_locked) {
        warnings.push('读者已锁定「' + old.name + '」，跳过自动更新。')
        return
      }
      const next = { ...after, last_updated_chapter_id: c.id, updated_at: time }
      storeLore(line, next)
      insert('memory_audit_logs', {
        id: uid(),
        batch_id: batch,
        book_id: book.id,
        branch_id: line.id,
        chapter_id: c.id,
        target_type: 'lore_entry',
        target_id: next.id,
        action,
        before_json: old ? json(old) : null,
        after_json: json(next),
        created_at: time,
      })
    }
    for (const e of [
      ...data.new_lore_entries,
      ...data.foreshadowing_updates.planted.map((f) => ({ ...f, category: 'foreshadowing' as const })),
    ]) {
      if (resolve(e.category, e.name)) {
        warnings.push('「' + e.name + '」已存在，未重复建档。')
        continue
      }
      change(undefined, makeLore(e, c.id), 'create')
    }
    for (const e of data.character_updates) {
      const l = resolve('character', e.name, e.id)
      if (!l) {
        warnings.push('找不到唯一对应角色「' + e.name + '」，请核对。')
        continue
      }
      change(
        l,
        {
          ...l,
          dynamic_state: e.dynamic_state,
          knowledge: [...new Set([...l.knowledge, ...e.knowledge_gained])],
        },
        'update',
      )
    }
    for (const e of data.foreshadowing_updates.resolved) {
      const l = resolve('foreshadowing', e.name, e.id)
      if (!l) {
        warnings.push('未找到对应伏笔「' + e.name + '」，请核对。')
        continue
      }
      change(l, { ...l, dynamic_state: e.resolution_note, status: 'resolved' }, 'resolve')
    }
    saveOptions(line, c.id, data.next_branch_options)
    if (request.branchOptionId)
      run('UPDATE branch_options SET selected=1 WHERE branch_id=? AND id=?', line.id, request.branchOptionId)
    run(
      "UPDATE interventions SET status='applied' WHERE chapter_id=? AND branch_id=? AND status='pending'",
      c.id,
      line.id,
    )
    update(
      'chapters',
      {
        status: 'completed',
        summary: data.chapter_summary,
        timeline_marker: data.timeline_marker,
        warnings_json: json([...new Set(warnings)]),
        events_json: json(data.events),
        error: '',
        updated_at: time,
      },
      'id=?',
      c.id,
    )
    update('branches', { head_chapter_id: c.id, updated_at: time }, 'id=?', line.id)
    saveWorld(lineById(line.id))
    touch(book.id)
  })
}
