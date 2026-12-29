import { freezeCurrent } from './snapshots.js'
import {
  type Book,
  type ShelfBook,
  type LorePage,
  type Passage,
  type PassagePage,
  type Category,
  type Chapter,
  type ChapterRef,
  type Volume,
  type Branch,
  type Workspace,
  type Option,
  type Lore,
  type Beat,
  type Task,
  LoreInput,
  type Preferences,
  type Genesis,
} from '@weiwan/shared'
import { atomic, insert, many, must, one, run, update } from './db.js'
import { check, json, now, parse, uid } from './config.js'

export type Line = Branch & {
  book_id: string
  master_outline: string
  seed_json: string
  progress_index: number
  progress_pct: number
}
export type ChapterRow = Omit<Chapter, 'beat_sheet' | 'warnings' | 'events' | 'options' | 'read_pct'> & {
  book_id: string
  volume_id: string
  beat_sheet_json: string
  warnings_json: string
  events_json: string
  world_json: string
  before_json: string
  prompt_snapshot_json: string
  token_usage_json: string
  request_json: string
  created_at: string
}
type BookRow = Omit<Book, 'tone_tags' | 'style_samples' | 'banned_phrases'> & {
  tone_tags_json: string
  style_samples_json: string
  banned_phrases_json: string
}
type LoreRow = Omit<Lore, 'aliases' | 'keywords' | 'knowledge'> & {
  aliases_json: string
  keywords_json: string
  knowledge_json: string
}
export const lineById = (id: string) => must<Line>('SELECT * FROM branches WHERE id=?', id)
export const activeLine = (bookId: string) =>
  must<Line>(
    'SELECT b.* FROM branches b JOIN books k ON k.active_branch_id=b.id WHERE k.id=? AND b.book_id=k.id',
    bookId,
  )
export const row = (id: string) =>
  must<ChapterRow>(
    'SELECT c.*,v.volume_index FROM chapters c JOIN volumes v ON c.volume_id=v.id WHERE c.id=?',
    id,
  )
export const headIndex = (line: Line) =>
  line.head_chapter_id
    ? must<{ chapter_index: number }>('SELECT chapter_index FROM chapters WHERE id=?', line.head_chapter_id)
        .chapter_index
    : 0
export const volumes = (branchId: string) =>
  many<Volume>(
    'SELECT id,volume_index,title,outline,start_chapter,end_chapter,status,digest_summary FROM volumes WHERE branch_id=? ORDER BY volume_index',
    branchId,
  )
export const taskFor = (bookId: string) =>
  one<Task>("SELECT id,chapter_id,stage,kind,status FROM tasks WHERE book_id=? AND status='running'", bookId)
export function idle(bookId: string) {
  check(!taskFor(bookId), '本书还有任务在进行，请稍后再试或先停止生成', 409)
}
export function touch(bookId: string) {
  update('books', { updated_at: now() }, 'id=?', bookId)
}
export const historySql = `WITH RECURSIVE history(id,parent_chapter_id) AS (
 SELECT id,parent_chapter_id FROM chapters INDEXED BY chapters_catalog WHERE id=?
 UNION SELECT c.id,c.parent_chapter_id FROM chapters c INDEXED BY chapters_catalog JOIN history h ON h.parent_chapter_id=c.id
)`
type BookmarkChapter = Pick<ChapterRow, 'id' | 'book_id' | 'branch_id' | 'chapter_index' | 'status'>
// Search only the ancestry of this line. Never ship entire chapters to build a
// result list. SQLite substr/instr both count Unicode code points, including emoji.
export function passages(line: Line, q: string, through: number): PassagePage {
  const limit = 20
  const rows = many<Passage>(
    historySql +
      `,
    hits AS MATERIALIZED (
      SELECT c.id, c.chapter_index, instr(lower(c.content),lower(?)) pos
      FROM history h JOIN chapters c ON c.id=h.id
      WHERE c.chapter_index<=? AND c.book_id=? AND c.status='completed'
    ),
    page AS MATERIALIZED (
      SELECT id,chapter_index,pos FROM hits WHERE pos>0 ORDER BY chapter_index DESC LIMIT ?
    )
    SELECT p.id,p.chapter_index,c.title,
      substr(c.content,max(1,p.pos-22),min(22,p.pos-1)) AS before,
      substr(c.content,p.pos,length(?)) AS match,
      substr(c.content,p.pos+length(?),36) AS after
    FROM page p JOIN chapters c ON p.id=c.id ORDER BY p.chapter_index DESC`,
    line.head_chapter_id,
    q,
    through,
    line.book_id,
    limit + 1,
    q,
    q,
  )
  return { items: rows.slice(0, limit), more: rows.length > limit }
}
export const progressChapter = (id: string) =>
  must<BookmarkChapter>('SELECT id,book_id,branch_id,chapter_index,status FROM chapters WHERE id=?', id)
export function belongs(line: Line, c: Pick<BookmarkChapter, 'book_id' | 'branch_id' | 'id'>) {
  return (
    c.book_id === line.book_id &&
    (c.branch_id === line.id ||
      !!one(historySql + ' SELECT 1 FROM history WHERE id=?', line.head_chapter_id, c.id))
  )
}
export function activeChapter(id: string) {
  const c = row(id),
    line = activeLine(c.book_id)
  check(belongs(line, c), '此章不在当前时间线上，请先切换时间线', 409)
  return { c, line }
}
// A line is the exact path back from its head plus its own unfinished chapters.
// The catalog index covers both sides of the recursion without loading body text.
export function chapterRefs(line: Line): ChapterRef[] {
  const fields =
    'c.id,c.parent_chapter_id,c.chapter_index,c.word_count,c.branch_id,c.volume_id,c.status,c.updated_at,c.title'
  return many<ChapterRef>(
    `WITH RECURSIVE past AS (
      SELECT ${fields} FROM chapters c INDEXED BY chapters_catalog WHERE c.id=?
      UNION ALL SELECT ${fields} FROM past p JOIN chapters c INDEXED BY chapters_catalog ON c.id=p.parent_chapter_id
       WHERE c.chapter_index<p.chapter_index
    ), visible AS (
      SELECT * FROM past
      UNION ALL SELECT ${fields} FROM chapters c WHERE c.branch_id=? AND c.status<>'completed'
    )
    SELECT c.id,c.branch_id,c.parent_chapter_id,c.chapter_index,v.volume_index,c.title,
      c.word_count,c.status,c.updated_at,coalesce(p.pct,0) read_pct
      FROM visible c JOIN volumes v ON v.id=c.volume_id
      LEFT JOIN reading_progress p ON p.chapter_id=c.id AND p.branch_id=?
      ORDER BY c.chapter_index`,
    line.head_chapter_id,
    line.id,
    line.id,
  )
}

type Totals = Pick<Book, 'chapter_count' | 'word_count'>
function counts(head: string | null): Totals {
  if (!head) return { chapter_count: 0, word_count: 0 }
  return must<Totals>(
    `WITH RECURSIVE path(parent_chapter_id,chapter_index,word_count) AS (
      SELECT parent_chapter_id,chapter_index,word_count FROM chapters INDEXED BY chapters_catalog WHERE id=?
      UNION ALL SELECT c.parent_chapter_id,c.chapter_index,c.word_count FROM path p
       JOIN chapters c INDEXED BY chapters_catalog ON c.id=p.parent_chapter_id AND c.chapter_index<p.chapter_index
    ) SELECT count(*) chapter_count,coalesce(sum(word_count),0) word_count FROM path`,
    head,
  )
}
const currentBook = `FROM books k JOIN branches b ON b.id=k.active_branch_id AND b.book_id=k.id
 LEFT JOIN chapters c INDEXED BY chapters_catalog ON c.id=b.head_chapter_id`
const summary = `(SELECT CASE WHEN length(art)=1 THEN art ELSE stamp END FROM book_covers WHERE book_id=k.id) cover,b.name branch_name,b.progress_index,b.progress_pct,coalesce(c.title,'') latest_title`

// Completed chapter paths are immutable. Rewrites, restores and imports create
// fresh IDs. Keep only shelf summaries, never prose, drafts or progress.
const shelfTotals = new Map<string, Totals>()
function onShelf(head: string | null): Totals {
  if (!head) return counts(null)
  const cached = shelfTotals.get(head)
  if (cached) return cached
  const total = counts(head)
  if (shelfTotals.size >= 512) shelfTotals.delete(shelfTotals.keys().next().value!)
  shelfTotals.set(head, total)
  return total
}

// The most recently opened book need not be the last one edited. Progress on a
// shared ancestor is always scoped to the selected timeline, never the source.
export function shelfBooks(): ShelfBook[] {
  type Item = Omit<ShelfBook, 'tone_tags' | 'chapter_count' | 'word_count' | 'sample'> & {
    tone_tags_json: string
    head_chapter_id: string | null
  }
  const rows = many<Item>(
    `SELECT k.id,k.title,k.synopsis,k.genre,k.tone_tags_json,k.created_at,k.updated_at,k.active_branch_id,
      ${summary},b.head_chapter_id,coalesce(p.updated_at,'') last_read_at,
      (SELECT count(*) FROM clippings x WHERE x.branch_id=b.id) clipping_count,
      (SELECT count(*) FROM branches v WHERE v.book_id=k.id) branch_count,
      coalesce(iif(r.chapter_index=b.progress_index,r.title,null),iif(c.chapter_index=b.progress_index,c.title,null),'') progress_title,
      (SELECT d.status FROM chapters d WHERE d.branch_id=b.id AND d.status<>'completed' AND d.status<>'planned'
         ORDER BY d.chapter_index LIMIT 1) draft_status
     ${currentBook}
     LEFT JOIN reading_progress p ON p.rowid=(SELECT rowid FROM reading_progress WHERE branch_id=b.id ORDER BY updated_at DESC, chapter_id LIMIT 1)
     LEFT JOIN chapters r INDEXED BY chapters_catalog ON r.id=p.chapter_id
    ORDER BY k.updated_at DESC,k.rowid DESC`,
  )
  return rows.map(({ tone_tags_json, head_chapter_id, ...row }) => {
    // A backup can have a branch bookmark but no per-chapter history.
    if (!row.progress_title && row.progress_index && head_chapter_id) {
      row.progress_title =
        one<{ title: string }>(
          historySql +
            ' SELECT c.title FROM history h JOIN chapters c INDEXED BY chapters_catalog ON c.id=h.id WHERE c.chapter_index=? LIMIT 1',
          head_chapter_id,
          row.progress_index,
        )?.title ?? ''
    }
    const sample = sampleSource(row.created_at, row.id)
    return { ...row, sample, tone_tags: parse<string[]>(tone_tags_json), ...onShelf(head_chapter_id) }
  })
}
// Import remaps all IDs and a reader may rename a book. The two creation
// stamps survive both, including libraries that predate the sample shelf.
const editions = {
  Tide: ['2026-12-28T21:02:25.437Z', '2026-12-28T21:02:25.463Z'],
  Tomorrow: ['2026-12-28T21:36:54.844Z', '2026-12-28T21:36:54.924Z'],
} as const
export function sampleSource(created: string, book: string): ShelfBook['sample'] {
  for (const key of ['Tide', 'Tomorrow'] as const) {
    const [origin, first] = editions[key]
    if (
      created === origin &&
      one('SELECT 1 FROM chapters WHERE book_id=? AND chapter_index=1 AND created_at=?', book, first)
    )
      return key
  }
  return null
}
export function sampleOnShelf(key: keyof typeof editions) {
  const [origin, first] = editions[key]
  return one<{ id: string; title: string }>(
    `SELECT b.id,b.title FROM books b WHERE b.created_at=? AND EXISTS
   (SELECT 1 FROM chapters c WHERE c.book_id=b.id AND c.chapter_index=1 AND c.created_at=?)
   ORDER BY b.updated_at DESC,b.rowid DESC LIMIT 1`,
    origin,
    first,
  )
}
export function bookInfo(id: string, totals?: Totals): Book {
  const data = must<BookRow & { head_chapter_id: string | null; line_outline: string }>(
    `SELECT k.*, ${summary},b.head_chapter_id,b.master_outline line_outline ${currentBook} WHERE k.id=?`,
    id,
  )
  const {
    style_samples_json,
    banned_phrases_json,
    tone_tags_json,
    head_chapter_id,
    line_outline,
    ...fields
  } = data
  return {
    ...fields,
    master_outline: line_outline,
    ...(totals ?? counts(head_chapter_id)),
    style_samples: parse(style_samples_json),
    banned_phrases: parse(banned_phrases_json),
    tone_tags: parse(tone_tags_json),
    auto_prefetch_enabled: !!data.auto_prefetch_enabled,
    spoiler_shield_enabled: !!data.spoiler_shield_enabled,
  }
}
export function workspace(id: string): Workspace {
  const line = activeLine(id)
  const chapters = chapterRefs(line)
  let chapter_count = 0,
    word_count = 0,
    head_index = 0
  for (const c of chapters) {
    if (c.status === 'completed') {
      chapter_count++
      word_count += c.word_count
    }
    if (c.id === line.head_chapter_id) head_index = c.chapter_index
  }
  return {
    book: bookInfo(id, { chapter_count, word_count }),
    branches: many<Branch>(
      'SELECT id,name,fork_index,head_chapter_id,parent_id,created_at FROM branches WHERE book_id=? ORDER BY created_at',
      id,
    ),
    volumes: volumes(line.id),
    chapters,
    head_index,
    lore_count: must<{ n: number }>('SELECT count(*) n FROM lore_entries WHERE branch_id=?', line.id).n,
    task: taskFor(id),
  }
}
export function options(branchId: string, id: string) {
  return many<Option>(
    'SELECT id,title,teaser,style_tag,planner_hint,selected FROM branch_options WHERE branch_id=? AND source_chapter_id=? ORDER BY rowid',
    branchId,
    id,
  ).map((o) => ({ ...o, selected: !!o.selected }))
}
export function chapter(id: string): Chapter {
  const c = must<
    Omit<
      ChapterRow,
      | 'world_json'
      | 'before_json'
      | 'prompt_snapshot_json'
      | 'token_usage_json'
      | 'request_json'
      | 'created_at'
    >
  >(
    `SELECT c.id,c.book_id,c.branch_id,c.parent_chapter_id,c.chapter_index,v.volume_index,c.volume_id,
      c.title,c.word_count,c.status,c.updated_at,c.content,c.summary,c.timeline_marker,
      c.beat_sheet_json,c.warnings_json,c.events_json,c.error,c.revision
      FROM chapters c JOIN volumes v ON v.id=c.volume_id WHERE c.id=?`,
    id,
  )
  const line = activeLine(c.book_id)
  check(belongs(line, c), '此章不在当前时间线上，请先切换时间线', 409)
  return {
    id: c.id,
    branch_id: c.branch_id,
    chapter_index: c.chapter_index,
    parent_chapter_id: c.parent_chapter_id,
    volume_index: c.volume_index,
    title: c.title,
    word_count: c.word_count,
    status: c.status,
    updated_at: c.updated_at,
    read_pct:
      one<{ pct: number }>('SELECT pct FROM reading_progress WHERE branch_id=? AND chapter_id=?', line.id, id)
        ?.pct || 0,
    content: c.content,
    summary: c.summary,
    timeline_marker: c.timeline_marker,
    beat_sheet: parse(c.beat_sheet_json),
    warnings: parse(c.warnings_json),
    events: parse(c.events_json),
    options: options(line.id, id),
    error: c.error,
    revision: c.revision,
  }
}
const loreFields =
  'id,name,category,aliases_json,keywords_json,knowledge_json,static_profile,dynamic_state,status,user_locked,always_include,first_seen_chapter_id,last_updated_chapter_id,updated_at'
function hydrateLore({ aliases_json, keywords_json, knowledge_json, ...x }: LoreRow): Lore {
  return {
    ...x,
    aliases: parse<string[]>(aliases_json),
    keywords: parse<string[]>(keywords_json),
    knowledge: parse<string[]>(knowledge_json),
    user_locked: !!x.user_locked,
    always_include: !!x.always_include,
  }
}
export function listLore(branchId: string): Lore[] {
  return many<LoreRow>(
    `SELECT ${loreFields} FROM lore_entries WHERE branch_id=? ORDER BY rowid`,
    branchId,
  ).map(hydrateLore)
}
export function getLore(branch: string, id: string) {
  return hydrateLore(
    must<LoreRow>(`SELECT ${loreFields} FROM lore_entries WHERE branch_id=? AND id=?`, branch, id),
  )
}
// Resolve exact names and aliases without parsing unrelated characters or
// thousands of static locations. Keep ambiguity handling identical to the writer.
export function resolveLore(branchId: string, category: Category, name: string, id?: string) {
  const rows = many<LoreRow>(
    `SELECT ${loreFields} FROM lore_entries WHERE branch_id=? AND category=? AND name=?
     UNION ALL
     SELECT ${loreFields} FROM lore_entries INDEXED BY lore_with_aliases
       WHERE branch_id=? AND category=? AND aliases_json!='[]' AND name<>?
         AND EXISTS(SELECT 1 FROM json_each(aliases_json) WHERE value=?)`,
    branchId,
    category,
    name,
    branchId,
    category,
    name,
    name,
  )
  const match = rows.find((x) => x.id === id) ?? (rows.length === 1 ? rows[0] : undefined)
  return match && hydrateLore(match)
}
export function lorePage(
  branch: string,
  category: Category,
  q: string,
  offset: number,
  limit: number,
): LorePage {
  const counts: LorePage['counts'] = {}
  for (const row of many<{ category: Category; n: number }>(
    'SELECT category,count(*) n FROM lore_entries WHERE branch_id=? GROUP BY category',
    branch,
  ))
    counts[row.category] = row.n
  const search = q.trim()
  const condition =
    'FROM lore_entries WHERE branch_id=? AND category=?' +
    (search
      ? ` AND instr(lower(name||' '||aliases_json||' '||keywords_json||' '||static_profile||' '||dynamic_state||' '||knowledge_json),lower(?))>0`
      : '')
  const params = search ? [branch, category, search] : [branch, category]
  const total = search
    ? must<{ n: number }>('SELECT count(*) n ' + condition, ...params).n
    : counts[category] || 0
  const items = many<LoreRow>(
    `SELECT ${loreFields} ${condition} ORDER BY rowid LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  ).map(hydrateLore)
  return { items, total, counts, offset }
}
export function storeLore(line: Line, entry: Lore) {
  const { aliases, keywords, knowledge, ...l } = entry
  const data = {
    ...l,
    book_id: line.book_id,
    branch_id: line.id,
    aliases_json: json(aliases),
    keywords_json: json(keywords),
    knowledge_json: json(knowledge),
    user_locked: +l.user_locked,
    always_include: +l.always_include,
  }
  if (one('SELECT id FROM lore_entries WHERE branch_id=? AND id=?', line.id, l.id))
    update('lore_entries', data, 'branch_id=? AND id=?', line.id, l.id)
  else insert('lore_entries', { ...data, created_at: now() })
}
export function makeLore(value: unknown, chapterId: string | null = null): Lore {
  return {
    ...LoreInput.parse(value),
    id: uid(),
    first_seen_chapter_id: chapterId,
    last_updated_chapter_id: chapterId,
    updated_at: now(),
  }
}
export function createVolume(
  line: Line,
  vol: Omit<Volume, 'id' | 'digest_summary'> & { digest_summary?: string },
) {
  const id = uid()
  insert('volumes', {
    digest_summary: '',
    ...vol,
    id,
    book_id: line.book_id,
    branch_id: line.id,
    created_at: now(),
    updated_at: now(),
  })
  return id
}
export function createChapter(line: Line, index: number, volumeId: string, beat: Beat | null) {
  const id = uid()
  insert('chapters', {
    id,
    book_id: line.book_id,
    branch_id: line.id,
    volume_id: volumeId,
    chapter_index: index,
    title: beat?.chapter_title || '待编剧',
    beat_sheet_json: json(beat),
    status: 'planned',
    created_at: now(),
    updated_at: now(),
  })
  return id
}
export function goals(id: string) {
  return many<{ id: string; instruction: string }>(
    "SELECT id,instruction FROM interventions WHERE branch_id=? AND scope='global_arc' AND status='applied' ORDER BY created_at",
    id,
  )
}
export function digests(id: string) {
  return many<{ start_chapter: number; end_chapter: number; summary: string }>(
    'SELECT start_chapter,end_chapter,summary FROM digests WHERE branch_id=? ORDER BY start_chapter',
    id,
  )
}
export type World = {
  lore: Lore[]
  volumes: Volume[]
  master_outline: string
  goals: ReturnType<typeof goals>
  digests: ReturnType<typeof digests>
  plans?: { chapter_index: number; beat_sheet: Beat }[]
}
function worldParts(line: Line): Omit<World, 'lore'> {
  const plans = many<{ chapter_index: number; beat_sheet_json: string }>(
    "SELECT chapter_index,beat_sheet_json FROM chapters WHERE branch_id=? AND status='planned' AND beat_sheet_json<>'null' ORDER BY chapter_index LIMIT 3",
    line.id,
  ).map((c) => ({ chapter_index: c.chapter_index, beat_sheet: parse<Beat>(c.beat_sheet_json) }))

  return {
    plans,
    volumes: volumes(line.id),
    master_outline: lineById(line.id).master_outline,
    goals: goals(line.id),
    digests: digests(line.id),
  }
}

export function world(line: Line): World {
  return { ...worldParts(line), lore: listLore(line.id) }
}
export function freezeLine(line: Line) {
  return freezeCurrent(line.book_id, line.id, worldParts(line), () =>
    many<LoreRow>(
      `SELECT ${loreFields} FROM lore_entries AS l WHERE l.branch_id=? AND NOT EXISTS (
       SELECT 1 FROM current_lore_refs r WHERE r.branch_id=l.branch_id AND r.lore_id=l.id
     ) ORDER BY l.rowid`,
      line.id,
    ).map(hydrateLore),
  )
}
export function saveWorld(line: Line) {
  const data = freezeLine(line)
  if (!line.head_chapter_id) update('branches', { seed_json: data }, 'id=?', line.id)
  else update('chapters', { world_json: data }, 'id=? AND branch_id=?', line.head_chapter_id, line.id)
}
export function createBook(p: Preferences, draft: Genesis) {
  const bookId = uid(),
    branchId = uid(),
    time = now()
  atomic(() => {
    const { tone_tags, style_samples, banned_phrases, ...rest } = p
    insert('books', {
      ...rest,
      id: bookId,
      title: draft.title,
      synopsis: draft.synopsis,
      tone_tags_json: json(tone_tags),
      style_samples_json: json(style_samples),
      banned_phrases_json: json(banned_phrases),
      master_outline: draft.master_outline,
      active_branch_id: branchId,
      created_at: time,
      updated_at: time,
    })
    insert('branches', {
      id: branchId,
      book_id: bookId,
      name: '主线',
      master_outline: draft.master_outline,
      created_at: time,
      updated_at: time,
    })
    const line = lineById(branchId)
    const vid = createVolume(line, {
      ...draft.first_volume,
      start_chapter: 1,
      volume_index: 1,
      status: 'ongoing',
    })
    for (const rule of draft.world_rules) storeLore(line, makeLore({ ...rule, category: 'rule' }))
    for (const person of draft.initial_characters)
      storeLore(line, makeLore({ ...person, category: 'character' }))
    draft.initial_chapters.forEach((beat, i) => createChapter(line, i + 1, vid, beat))
    saveWorld(line)
  })
  return workspace(bookId)
}
export function progress(line: Line, c: BookmarkChapter, pct: number, savedAt?: number) {
  // Both clocks belong to this local device. Accept old clients without a stamp.
  // Imported bookmarks with a clock in the future must never freeze a local book.
  const time = Date.now()
  const stamp = new Date(Math.min(savedAt ?? time, time + 1000)).toISOString()
  return atomic(() => {
    if (savedAt !== undefined) {
      const newest = one<{ updated_at: string }>(
        'SELECT updated_at FROM reading_progress WHERE branch_id=? ORDER BY updated_at DESC LIMIT 1',
        line.id,
      )
      if (newest && stamp < newest.updated_at && Date.parse(newest.updated_at) <= time + 1000) return false
    }
    run(
      'INSERT INTO reading_progress VALUES (?,?,?,?) ON CONFLICT(branch_id,chapter_id) DO UPDATE SET pct=max(pct,excluded.pct),updated_at=excluded.updated_at',
      line.id,
      c.id,
      pct,
      stamp,
    )
    update('branches', { progress_index: c.chapter_index, progress_pct: pct }, 'id=?', line.id)
    return true
  })
}
