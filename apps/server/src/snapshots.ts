// A book-local dictionary stores each immutable version once. Chapters retain lists
// of small integer references, so a character unchanged across 300 chapters has
// one copy in the archive. Version 1 backups with embedded states remain readable.
import { Beat, LoreInput, z } from '@weiwan/shared'
import { db, must, run } from './db.js'
import { check, json, parse } from './config.js'
import type { World } from './repository.js'

const uuid = z.string().uuid()
const lore = LoreInput.extend({
  id: uuid,
  first_seen_chapter_id: uuid.nullable(),
  last_updated_chapter_id: uuid.nullable(),
  updated_at: z.string(),
})
const volume = z.object({
  id: uuid,
  volume_index: z.number().int().positive(),
  title: z.string(),
  outline: z.string(),
  digest_summary: z.string(),
  start_chapter: z.number().int().positive(),
  end_chapter: z.number().int().positive(),
  status: z.enum(['planning', 'ongoing', 'completed']),
})
const goal = z.object({ id: uuid, instruction: z.string() })
const digest = z.object({
  start_chapter: z.number().int().positive(),
  end_chapter: z.number().int().positive(),
  summary: z.string(),
})
const future = z.object({ chapter_index: z.number().int().positive(), beat_sheet: Beat })
const shapes = {
  lore,
  volumes: volume,
  goals: goal,
  digests: digest,
  plans: future,
  master_outline: z.string(),
}
type Kind = keyof typeof shapes
const raw = z.object({
  lore: z.array(lore),
  volumes: z.array(volume).min(1),
  goals: z.array(goal),
  digests: z.array(digest),
  master_outline: z.string(),
  plans: z.array(future).max(3).optional(),
})
const ref = z.number().int().positive().safe()
const compact = z.object({
  encoding: z.literal('refs'),
  lore: z.array(ref),
  volumes: z.array(ref).min(1),
  goals: z.array(ref),
  digests: z.array(ref),
  master_outline: ref,
  plans: z.array(ref).max(3),
})
export type HistoryPart = { ref: number; kind: string; value_json: string }

type Parts = Omit<World, 'lore'>
type Intern = (kind: Kind, item: unknown) => number
// Imported databases have no derived index. Rebuild missing references in a
// single pass. Changed rows are invalidated by SQLite, including on rollback.
export function freezeCurrent(
  bookId: string,
  branchId: string,
  state: Parts,
  readMissing: () => World['lore'],
) {
  return freeze(bookId, state, (intern) => {
    for (const record of readMissing()) {
      const ref = intern('lore', record)
      run('INSERT INTO current_lore_refs(branch_id,lore_id,ref) VALUES(?,?,?)', branchId, record.id, ref)
    }
    // Aggregate the ordered reference array in SQLite, avoiding a JS object
    // allocation for every unchanged entity on every chapter.
    const row = must<{ refs: string }>(
      `SELECT json_group_array(ref) AS refs FROM (
      SELECT r.ref FROM lore_entries l INDEXED BY lore_in_creation_order
      JOIN current_lore_refs r ON r.branch_id=l.branch_id AND r.lore_id=l.id
      WHERE l.branch_id=? ORDER BY l.rowid)`,
      branchId,
    )
    return parse<number[]>(row.refs)
  })
}
export function freezeWorld(bookId: string, state: World) {
  return freeze(bookId, state, (intern) => state.lore.map((l) => intern('lore', l)))
}
function freeze(bookId: string, state: Parts, refs: (intern: Intern) => number[]): string {
  const lookup = db
    .prepare('SELECT ref FROM history_objects WHERE book_id=? AND kind=? AND value_json=?')
    .pluck()
  const create = db.prepare('INSERT INTO history_objects (book_id,ref,kind,value_json) VALUES (?,?,?,?)')
  let largest = Number(
    db.prepare('SELECT coalesce(max(ref),0) FROM history_objects WHERE book_id=?').pluck().get(bookId),
  )
  function intern(kind: Kind, item: unknown) {
    const serialized = json(item)
    const found = lookup.get(bookId, kind, serialized)
    if (found !== undefined) return Number(found)
    create.run(bookId, ++largest, kind, serialized)
    return largest
  }
  return json({
    encoding: 'refs',
    lore: refs(intern),
    volumes: state.volumes.map((v) => intern('volumes', v)),
    goals: state.goals.map((g) => intern('goals', g)),
    digests: state.digests.map((d) => intern('digests', d)),
    master_outline: intern('master_outline', state.master_outline),
    plans: state.plans?.map((p) => intern('plans', p)) || [],
  })
}
function unpack<T extends Kind>(k: T, part: HistoryPart | undefined): z.output<(typeof shapes)[T]> {
  check(part && part.kind === k, '快照含缺失或类型不匹配的历史记录')
  return shapes[k].parse(parse(part.value_json)) as z.output<(typeof shapes)[T]>
}
export function thawWorld(bookId: string, source: string): World {
  const obj = parse<{ encoding?: string }>(source)
  if (obj?.encoding !== 'refs') return raw.parse(obj)
  const parts = compact.parse(obj)
  const read = db.prepare('SELECT ref,kind,value_json FROM history_objects WHERE book_id=? AND ref=?')
  const item = <T extends Kind>(key: T, n: number) =>
    unpack(key, read.get(bookId, n) as HistoryPart | undefined)
  return {
    master_outline: item('master_outline', parts.master_outline),
    lore: parts.lore.map((n) => item('lore', n)),
    volumes: parts.volumes.map((n) => item('volumes', n)),
    goals: parts.goals.map((n) => item('goals', n)),
    digests: parts.digests.map((n) => item('digests', n)),
    plans: parts.plans.map((n) => item('plans', n)),
  }
}
export function historyValidator(objects: HistoryPart[], chapters: Map<string, unknown>) {
  const kinds = new Map<number, string>()
  for (const entry of objects) {
    ref.parse(entry.ref)
    check(!kinds.has(entry.ref) && Object.hasOwn(shapes, entry.kind), '重复或未知的历史条目')
    kinds.set(entry.ref, entry.kind)
    const part = unpack(entry.kind as Kind, entry)
    if (typeof part === 'object' && 'first_seen_chapter_id' in part) {
      for (const id of [part.first_seen_chapter_id, part.last_updated_chapter_id])
        check(!id || chapters.has(id), '快照设定引用了不存在的章节')
    }
  }
  return (source: string) => {
    if (!source) return
    const value = parse<{ encoding?: string }>(source)
    if (value?.encoding !== 'refs') {
      raw.parse(value)
      return
    }
    const state = compact.parse(value)
    for (const key of Object.keys(shapes) as Kind[]) {
      const refs = state[key]
      for (const n of typeof refs === 'number' ? [refs] : refs)
        check(kinds.get(n) === key, '找不到历史快照中的 ' + key + ' 条目')
    }
  }
}
