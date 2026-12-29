import { Router } from 'express'
import { Beat, LoreInput, z, type Lore, type Outline, type Activity } from '@weiwan/shared'
import { check, now, parse, json, uid } from './config.js'
import { atomic, many, must, one, run, update, insert } from './db.js'
import {
  activeLine,
  goals,
  digests,
  volumes,
  idle,
  saveWorld,
  makeLore,
  storeLore,
  getLore,
  touch,
  type Line,
} from './repository.js'
import { pending } from './rolling.js'

function writable(id: string, expected?: string) {
  const line = activeLine(id)
  idle(id)
  if (expected) check(expected === line.id, '时间线已变更，请刷新', 409)
  return line
}
function changed(line: Line) {
  saveWorld(line)
  touch(line.book_id)
}
function findLore(line: Line, id: string) {
  return getLore(line.id, id)
}
function getOutline(line: Line): Outline {
  return {
    master_outline: line.master_outline,
    volumes: volumes(line.id),
    chapters: pending(line.id)
      .filter((x) => x.beat_sheet_json !== 'null')
      .map((x) => ({ id: x.id, chapter_index: x.chapter_index, beat_sheet: parse<Beat>(x.beat_sheet_json) })),
    goals: goals(line.id),
    digests: digests(line.id),
  }
}
type AuditRow = Omit<Activity, 'before' | 'after'> & {
  book_id: string
  branch_id: string
  before_json: string | null
  after_json: string | null
}
const sql = 'SELECT a.*,c.chapter_index FROM memory_audit_logs a JOIN chapters c ON c.id=a.chapter_id'
function auditOutput(a: AuditRow) {
  const { before_json, after_json, ...x } = a
  return {
    ...x,
    before: before_json ? parse(before_json) : null,
    after: after_json ? parse(after_json) : null,
    rolled_back: !!a.rolled_back,
  }
}
function rollbackOne(a: AuditRow, line: Line) {
  check(!a.rolled_back && a.branch_id === line.id, '该记录已撤销或不在当前时间线', 409)
  const before: unknown = a.before_json ? parse(a.before_json) : null
  const conflict = '目标已被手动修改或后续章节更新，请先处理较新的变更。'
  if (a.target_type === 'lore_entry') {
    const current = findLore(line, a.target_id)
    check(!current.user_locked, '此条目已锁定，撤销前请先解除锁定', 409)
    const after = parse<Lore>(a.after_json!)
    const same = (x: Lore) =>
      json([
        x.id,
        x.name,
        x.status,
        x.aliases,
        x.keywords,
        x.knowledge,
        x.static_profile,
        x.dynamic_state,
        x.category,
        x.always_include,
        x.first_seen_chapter_id,
        x.last_updated_chapter_id,
      ])
    check(same(current) === same(after), conflict, 409)
    if (before) {
      const v = before as Lore
      storeLore(line, {
        ...LoreInput.parse(v),
        id: current.id,
        first_seen_chapter_id: v.first_seen_chapter_id,
        last_updated_chapter_id: v.last_updated_chapter_id,
        updated_at: now(),
      })
    } else run('DELETE FROM lore_entries WHERE id=? AND branch_id=?', a.target_id, line.id)
  } else if (a.target_type === 'volume') {
    const v = volumes(line.id).find((x) => x.id === a.target_id)
    check(v, conflict, 409)
    const after = parse<{ title: string; outline: string }>(a.after_json!)
    check(v.outline === after.outline && v.title === after.title, conflict, 409)
    if (before) {
      const old = z.object({ title: z.string(), outline: z.string() }).parse(before)
      update('volumes', { ...old, updated_at: now() }, 'id=? AND branch_id=?', a.target_id, line.id)
    } else {
      check(
        !one('SELECT 1 FROM chapters WHERE volume_id=?', v.id) && volumes(line.id).at(-1)?.id === v.id,
        '请先撤销或移除此卷的所有待写章纲',
        409,
      )
      run('DELETE FROM volumes WHERE id=? AND branch_id=?', v.id, line.id)
    }
  } else {
    const p = pending(line.id).find((x) => x.id === a.target_id),
      after = parse<{ beat_sheet_json: string; title: string; volume_id: string }>(a.after_json!)
    check(
      p &&
        p.title === after.title &&
        p.volume_id === after.volume_id &&
        p.beat_sheet_json === after.beat_sheet_json,
      conflict,
      409,
    )
    if (before) {
      const old = z
        .object({ title: z.string(), beat_sheet_json: z.string(), volume_id: z.string().uuid() })
        .parse(before)
      check(
        volumes(line.id).some((v) => v.id === old.volume_id),
        '未找到旧卷，不能撤销',
      )
      update('chapters', { ...old, updated_at: now() }, 'id=? AND branch_id=?', p.id, line.id)
    } else {
      check(pending(line.id).at(-1)?.id === p.id, '请从最后一份待写草纲开始撤销', 409)
      run('DELETE FROM chapters WHERE id=? AND branch_id=?', p.id, line.id)
    }
  }
  update('memory_audit_logs', { rolled_back: 1 }, 'id=?', a.id)
}
export function rollback(id: string, batch = false) {
  const item = must<AuditRow>(sql + ' WHERE a.id=?', id)
  const line = writable(item.book_id, item.branch_id)
  const group = batch
    ? many<AuditRow>(
        sql + ' WHERE a.branch_id=? AND a.batch_id=? AND rolled_back=0 ORDER BY a.rowid DESC',
        line.id,
        item.batch_id,
      )
    : [item]
  check(group.length, '该批次已经撤销', 409)
  atomic(() => {
    for (const entry of group) rollbackOne(entry, line)
    changed(line)
  })
  return { count: group.length }
}
export const governance: Router = Router()
const r = governance
r.post('/books/:id/lore', (req, res) => {
  const line = writable(req.params.id, req.body.branch_id)
  const value = makeLore(req.body, line.head_chapter_id)
  atomic(() => {
    storeLore(line, value)
    changed(line)
  })
  res.status(201).json(value)
})
r.put('/books/:id/lore/:loreId', (req, res) => {
  const line = writable(req.params.id, req.body.branch_id)
  const target = findLore(line, req.params.loreId)
  if (req.body.updated_at)
    check(target.updated_at === req.body.updated_at, '该设定已被修改，请刷新后再试', 409)
  const value = { ...target, ...LoreInput.parse({ ...target, ...req.body }), updated_at: now() }
  atomic(() => {
    storeLore(line, value)
    changed(line)
  })
  res.json(value)
})
r.delete('/books/:id/lore/:loreId', (req, res) => {
  const line = writable(req.params.id, req.body.branch_id)
  const target = findLore(line, req.params.loreId)
  atomic(() => {
    run('DELETE FROM lore_entries WHERE branch_id=? AND id=?', line.id, target.id)
    changed(line)
  })
  res.json({ deleted: true })
})
r.get('/books/:id/outlines', (req, res) => {
  res.json(getOutline(activeLine(req.params.id)))
})
const OutlineChanges = z.object({
  branch_id: z.string().uuid().optional(),
  master_outline: z.string().trim().min(1).max(60000).optional(),
  volumes: z
    .array(
      z.object({
        id: z.string().uuid(),
        title: z.string().trim().min(1).max(500),
        outline: z.string().trim().min(1).max(60000),
      }),
    )
    .optional(),
  chapters: z
    .array(z.object({ id: z.string().uuid(), beat_sheet: Beat }))
    .max(30)
    .optional(),
  goals: z
    .array(z.object({ id: z.string().optional(), instruction: z.string().trim().min(1).max(8000) }))
    .max(500)
    .optional(),
})
r.put('/books/:id/outlines', (req, res) => {
  const d = OutlineChanges.parse(req.body),
    line = writable(req.params.id, d.branch_id)
  atomic(() => {
    if (d.master_outline)
      update('branches', { master_outline: d.master_outline, updated_at: now() }, 'id=?', line.id)
    for (const v of d.volumes || [])
      check(
        update(
          'volumes',
          { title: v.title, outline: v.outline, updated_at: now() },
          'branch_id=? AND id=?',
          line.id,
          v.id,
        ).changes,
        '卷纲不存在',
      )
    for (const c of d.chapters || [])
      check(
        update(
          'chapters',
          { title: c.beat_sheet.chapter_title, beat_sheet_json: json(c.beat_sheet), updated_at: now() },
          "branch_id=? AND id=? AND status='planned'",
          line.id,
          c.id,
        ).changes,
        '仅可修改当前时间线的待写章节',
      )
    if (d.goals) {
      const old = goals(line.id)
      for (const g of old)
        if (!d.goals.some((x) => g.id === x.id && g.instruction === x.instruction))
          update('interventions', { status: 'archived' }, 'id=?', g.id)
      for (const g of d.goals)
        if (!old.some((x) => g.id === x.id && g.instruction === x.instruction))
          insert('interventions', {
            id: uid(),
            book_id: line.book_id,
            branch_id: line.id,
            chapter_id: line.head_chapter_id,
            scope: 'global_arc',
            instruction: g.instruction,
            status: 'applied',
            created_at: now(),
          })
    }
    changed(line)
  })
  res.json(getOutline(activeLine(req.params.id)))
})
r.get('/books/:id/memory-logs', (req, res) => {
  const line = activeLine(req.params.id)
  const limit = z.coerce.number().int().min(1).max(1000).optional().parse(req.query.limit) ?? 150
  const offset = z.coerce.number().int().nonnegative().optional().parse(req.query.offset) ?? 0
  res.json(
    many<AuditRow>(
      sql + ' WHERE a.branch_id=? ORDER BY a.rowid DESC LIMIT ? OFFSET ?',
      line.id,
      limit,
      offset,
    ).map(auditOutput),
  )
})
r.post('/memory-logs/:id/rollback', (req, res) => {
  res.json(rollback(req.params.id, req.body.batch === true))
})
