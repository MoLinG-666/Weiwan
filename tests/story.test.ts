// Private, in-memory-sized SQLite fixtures for transactional tests only. No service or vendor key needed.
import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Archive, Beat, Generation, Genesis, Preferences } from '@weiwan/shared'
const sandbox = mkdtempSync(join(tmpdir(), 'weiwan-story-'))
process.env.NOVEL_DATA_DIR = sandbox
const { db, run, atomic } = await import('../apps/server/src/db.js')
const {
  activeLine,
  createBook,
  listLore,
  storeLore,
  resolveLore,
  lorePage,
  shelfBooks,
  passages,
  freezeLine,
  row,
  bookInfo,
  chapterRefs,
  chapter,
  world,
  saveWorld,
  progress,
  belongs,
  workspace,
} = await import('../apps/server/src/repository.js')
const { applyArchive } = await import('../apps/server/src/archive.js')
const { forkLine } = await import('../apps/server/src/branches.js')
const { rollback } = await import('../apps/server/src/governance.js')
const { digestWindows } = await import('../apps/server/src/rolling.js')
const { freezeWorld, thawWorld } = await import('../apps/server/src/snapshots.js')
const { stateAfter, stateForRewrite } = await import('../apps/server/src/branches.js')
const { backup, importBackup, asText } = await import('../apps/server/src/backup.js')
const { makeLore, createChapter, volumes } = await import('../apps/server/src/repository.js')
after(() => {
  db.close()
  rmSync(sandbox, { recursive: true, force: true })
})
const characters = ['阿青', '舟翁', '白鸥'].map((name) => ({
  name,
  static_profile: '人物 ' + name,
  dynamic_state: '渡口',
}))
const rules = ['逆流', '潮表', '摆渡'].map((name) => ({ name, static_profile: '规则 ' + name }))
const sheet = Beat.parse({
  chapter_title: '夜航',
  core_conflict: '起雾',
  beats: ['点灯', '摇橹', '到岸'],
  featured_characters: ['阿青'],
})
const preferences = Preferences.parse({ user_premise: '渡口会消失' })
const draft = Genesis.parse({
  title: '雾港',
  synopsis: '潮起后，渡口在河心出现。',
  master_outline: '寻找消失的渡口',
  initial_characters: characters,
  world_rules: rules,
  first_volume: { title: '初潮', outline: '重返旧岸' },
  initial_chapters: [sheet, sheet, sheet],
})
const choices = ['潮生', '寂静', '拾贝'].map((title) => ({
  title,
  style_tag: '悬疑',
  teaser: '何时靠岸？',
  planner_hint: '码头上有行人',
}))
function story() {
  return createBook(preferences, draft)
}
function archive(id: string, n: number) {
  const book = bookInfo(id),
    line = activeLine(id)
  const ref = chapterRefs(line).find((c) => c.chapter_index === n)!
  const current = row(ref.id)
  run(
    'UPDATE chapters SET parent_chapter_id=?,before_json=?,content=? WHERE id=?',
    line.head_chapter_id,
    JSON.stringify(world(line)),
    '雾气散开。',
    current.id,
  )
  const data = Archive.parse({
    chapter_summary: '抵达第' + n + '处渡口',
    timeline_marker: '子时',
    character_updates: characters
      .slice(0, 2)
      .map((l) => ({ name: l.name, dynamic_state: '对岸' + n, knowledge_gained: ['第' + n + '夜'] })),
    new_lore_entries: [],
    foreshadowing_updates: { planted: [{ name: '线索' + n, static_profile: '一片羽毛' }], resolved: [] },
    next_branch_options: choices,
    consistency_warnings: [],
  })
  applyArchive(line, row(ref.id), book, Generation.parse({}), data)
  return row(current.id)
}
test('user locks prevent archive overwrites, ancestor is fixed at fork, late pagehide belongs to original branch', () => {
  const { book } = story()
  const line = activeLine(book.id)
  const lock = listLore(line.id).find((l) => l.name === '舟翁')!
  storeLore(line, { ...lock, user_locked: true })
  saveWorld(line)
  const ch1 = archive(book.id, 1),
    past = world(activeLine(book.id))
  const ch2 = archive(book.id, 2)
  assert.equal(listLore(line.id).find((l) => l.name === '舟翁')?.dynamic_state, '渡口')
  assert.match(chapter(ch2.id).warnings.join(''), /锁定/)
  assert.equal(bookInfo(book.id).chapter_count, 2)
  const a = activeLine(book.id)
  const b = atomic(() => forkLine(a, ch1, past, '第二条河', true))
  assert.equal(chapterRefs(b).length, 1)
  assert.equal(bookInfo(book.id).chapter_count, 1)
  assert.equal(listLore(b.id).find((l) => l.name === '阿青')?.dynamic_state, '对岸1')
  assert.equal(listLore(a.id).find((l) => l.name === '阿青')?.dynamic_state, '对岸2')
  assert(!listLore(b.id).some((l) => l.name === '线索2'))
  assert(!belongs(b, ch2) && belongs(a, ch2))
  progress(a, ch2, 0.76)
  assert.equal(workspace(book.id).book.progress_pct, 0)
  assert.throws(() => chapter(ch2.id))
  assert.equal(db.pragma('foreign_key_check').length, 0)
  atomic(() => run('DELETE FROM books WHERE id=?', book.id))
  assert(!db.prepare('SELECT 1 FROM chapters WHERE book_id=?').get(book.id))
})
test('a conflicting archive never partially commits', () => {
  const { book } = story()
  const c = archive(book.id, 1),
    before = world(activeLine(book.id))
  assert.throws(() =>
    atomic(() => {
      run('DELETE FROM lore_entries WHERE book_id=?', book.id)
      run('UPDATE chapters SET status=? WHERE id=?', 'bad', c.id)
    }),
  )
  assert.deepEqual(world(activeLine(book.id)), before)
})
test('undo a complete archive batch, keep later edits and locks intact on conflict', () => {
  const { book } = story()
  const line = activeLine(book.id)
  const before = listLore(line.id)
  const c = archive(book.id, 1)
  const key = db
    .prepare('SELECT id FROM memory_audit_logs WHERE chapter_id=? ORDER BY rowid LIMIT 1')
    .pluck()
    .get(c.id) as string
  const after = listLore(line.id)
  const edited = { ...after.find((l) => l.name === '阿青')!, dynamic_state: '手工保存' }
  storeLore(line, edited)
  assert.throws(() => rollback(key, true), /手动修改/)
  assert.equal(listLore(line.id).find((l) => l.name === '舟翁')?.dynamic_state, '对岸1')
  storeLore(line, { ...after.find((l) => l.name === '阿青')!, user_locked: true })
  assert.throws(() => rollback(key, true), /锁定/)
  storeLore(
    line,
    after.find((l) => l.name === '阿青')!,
  )
  assert.equal(rollback(key, true).count, 3)
  assert.deepEqual(
    listLore(line.id).map((l) => [l.name, l.dynamic_state, l.knowledge]),
    before.map((l) => [l.name, l.dynamic_state, l.knowledge]),
  )
  assert.throws(() => rollback(key, true), /撤销/)
})
test('digest windows cover long histories exactly once and leave 12–15 recent chapters', () => {
  const prior: { start_chapter: number; end_chapter: number }[] = []
  for (let n = 1; n <= 500; n++) {
    for (const { from, to } of digestWindows(n, prior)) {
      const index = prior.findIndex((v) => v.start_chapter === from)
      const part = { start_chapter: from, end_chapter: to }
      if (index >= 0) prior[index] = part
      else prior.push(part)
    }
    if (n <= 20) {
      assert.equal(prior.length, 0)
      continue
    }
    let last = 0
    for (const part of prior) {
      assert.equal(part.start_chapter, last + 1)
      assert(part.end_chapter - last <= 10)
      last = part.end_chapter
    }
    assert(n - last >= 12 && n - last <= 15, 'index ' + n)
  }
})

test('immutable snapshot references deduplicate, round-trip, reject dangling references and cascade', () => {
  const { book } = story()
  const b = activeLine(book.id)
  const state = world(b)
  const a = freezeWorld(book.id, state)
  const count = () =>
    db.prepare('SELECT count(*) FROM history_objects WHERE book_id=?').pluck().get(book.id) as number
  const n = count()
  assert.deepEqual(thawWorld(book.id, a), state)
  for (let i = 0; i < 4; i++) saveWorld(b)
  assert.equal(count(), n)
  storeLore(b, { ...state.lore[0], static_profile: '手动修订' })
  saveWorld(b)
  assert.equal(count(), n + 1)
  assert.deepEqual(thawWorld(book.id, a), state)
  const c = archive(book.id, 1)
  const old = thawWorld(book.id, c.world_json)
  assert.equal(old.plans?.length, 2)
  const source = backup(book.id)
  const data = importBackup(source)
  const copy = activeLine(String(data.imported[0].id))
  assert.notEqual(copy.id, b.id)
  const restored = thawWorld(copy.book_id, row(copy.head_chapter_id!).world_json)
  assert.deepEqual(
    restored.lore.map((l) => l.name),
    old.lore.map((l) => l.name),
  )
  assert.notEqual(restored.lore[0].id, old.lore[0].id)
  assert.deepEqual(restored.plans, old.plans)
  source.works[0].history_objects.length = 0
  assert.throws(() => importBackup(source), /历史快照/)
  run('DELETE FROM books WHERE id=?', book.id)
  assert.equal(count(), 0)
  assert.equal(db.pragma('foreign_key_check').length, 0)
})
test('rewriting rewinds this chapter, retaining reader edits and only the proper branch state', () => {
  const { book } = story()
  const c = archive(book.id, 1)
  const line = activeLine(book.id)
  const person = listLore(line.id).find((l) => l.name === '阿青')!
  storeLore(line, { ...person, static_profile: '读者定稿', user_locked: true })
  storeLore(
    line,
    makeLore({ name: '不熄灯', category: 'item', user_locked: true, static_profile: '手动添加' }, c.id),
  )
  saveWorld(line)
  const state = stateForRewrite(line, c)
  const who = state.lore.find((l) => l.name === '阿青')!
  assert(who.user_locked)
  assert.equal(who.static_profile, '读者定稿')
  assert.equal(who.dynamic_state, '渡口')
  assert.equal(who.knowledge.length, 0)
  assert(!state.lore.some((l) => l.name === '线索1'))
  assert(state.lore.some((l) => l.name === '不熄灯' && l.first_seen_chapter_id === null))
  const fork = atomic(() => forkLine(line, c, world(line), '新线', true))
  storeLore(fork, makeLore({ name: '只在分支出现', category: 'rule' }, c.id))
  createChapter(fork, 2, volumes(fork.id)[0].id, sheet)
  archive(book.id, 2)
  const again = stateAfter(activeLine(book.id), c)
  assert(again.lore.some((l) => l.name === '只在分支出现'))
  assert(!again.lore.some((l) => l.name === '线索2'))
  assert(!listLore(line.id).some((l) => l.name === '只在分支出现'))
})
test('reading bookmark may move backward while the finished marker stays on the chapter', () => {
  const { book } = story(),
    c = archive(book.id, 1),
    line = activeLine(book.id)
  progress(line, c, 1)
  progress(line, c, 0)
  assert.equal(workspace(book.id).book.progress_pct, 0)
  assert.equal(chapterRefs(line)[0].read_pct, 1)
})
test('text search respects the branch, chapter limit, literal wildcards and Unicode', () => {
  const { book } = story()
  const a = archive(book.id, 1)
  const state = world(activeLine(book.id))
  const b = archive(book.id, 2)
  const line = activeLine(book.id)
  run('UPDATE chapters SET content=? WHERE id=?', '⚓🌕雾气散开。 5%_ XyZ 记号', a.id)
  run('UPDATE chapters SET content=? WHERE id=?', '雾气散开。河底的线索', b.id)
  const both = passages(line, '雾气', 2).items
  assert.deepEqual(
    both.map((x) => x.id),
    [b.id, a.id],
  )
  assert.equal(both[1].before, '⚓🌕')
  assert.equal(both[1].match, '雾气')
  assert.equal(passages(line, 'xyz', 1).items[0].match, 'XyZ')
  assert.equal(passages(line, '%_', 1).items.length, 1)
  assert.equal(passages(line, '河底', 1).items.length, 0)
  const fork = atomic(() => forkLine(line, a, state, '查找分支', true))
  assert.equal(passages(fork, '河底', 500).items.length, 0)
  assert.equal(passages(fork, '雾气', 500).items[0].id, a.id)
})
test('shelf, export and stale bookmarks follow a branch path, including ancestors with no progress row', () => {
  const { book } = story()
  const first = archive(book.id, 1)
  const state = world(activeLine(book.id))
  const shelf = () => shelfBooks().find((b) => b.id === book.id)!
  assert.equal(shelf().chapter_count, 1)
  const second = archive(book.id, 2)
  const line = activeLine(book.id)
  run('UPDATE branches SET progress_index=1 WHERE id=?', line.id)
  assert.equal(shelf().progress_title, first.title)
  assert.equal(shelf().chapter_count, 2)
  assert.equal(shelf().word_count, workspace(book.id).book.word_count)
  assert(!('master_outline' in shelf()))
  const t = Date.now()
  assert(progress(line, second, 0.56, t))
  assert(!progress(line, first, 0.87, t - 700))
  assert.equal(shelf().progress_index, 2)
  assert.equal(shelf().progress_pct, 0.56)
  const fork = atomic(() => forkLine(line, first, state, '小河', true))
  assert(progress(fork, first, 0.32, t + 1))
  assert.equal(shelf().chapter_count, 1)
  assert.equal(shelf().progress_pct, 0.32)
  assert.equal(shelf().progress_title, first.title)
  assert.doesNotMatch(asText(book.id, false), /第 2 章/)
  assert.match(asText(book.id, true, line.id), /### 第 2 章/)
  assert.doesNotMatch(asText(book.id, true, line.id), /### 第 3 章/)
  assert(progress(line, second, 0.97, t + 2))
  assert.equal(shelf().progress_pct, 0.32)
})
test('snapshot index is consistent across manual edits, deletion, rollback and backup restore', () => {
  const { book } = story(),
    line = activeLine(book.id)
  const original = freezeLine(line)
  const entries = listLore(line.id)
  const before = world(line)
  assert.deepEqual(thawWorld(book.id, original), before)
  assert.throws(
    () =>
      atomic(() => {
        storeLore(line, { ...entries[0], dynamic_state: '倾覆' })
        run('DELETE FROM lore_entries WHERE branch_id=? AND id=?', line.id, entries[1].id)
        const after = freezeLine(line)
        assert.notEqual(after, original)
        assert.deepEqual(thawWorld(book.id, after), world(line))
        throw Error('cancel test transaction')
      }),
    /cancel test/,
  )
  assert.equal(freezeLine(line), original)
  storeLore(line, { ...entries[1], user_locked: true, aliases: ['改过的名字'] })
  saveWorld(line)
  assert.deepEqual(thawWorld(book.id, original), before)
  const pack = backup(book.id)
  assert(!('current_lore_refs' in pack.works[0]))
  const restored = activeLine(String(importBackup(pack).imported[0].id))
  assert.deepEqual(thawWorld(restored.book_id, freezeLine(restored)), world(restored))
  assert.equal(listLore(restored.id)[1].aliases[0], '改过的名字')
  assert.equal(db.pragma('foreign_key_check').length, 0)
})
test('lore resolver handles ambiguous aliases and paginates category search in stable order', () => {
  const { book } = story(),
    line = activeLine(book.id)
  const [a, b] = listLore(line.id).filter((x) => x.category === 'character')
  storeLore(line, { ...a, aliases: ['船夫', '阿六'], keywords: ['纸灯%'] })
  storeLore(line, { ...b, aliases: ['船夫'], knowledge: ['记得那一夜'] })
  assert.equal(resolveLore(line.id, 'character', '船夫'), undefined)
  assert.equal(resolveLore(line.id, 'character', '船夫', b.id)?.id, b.id)
  assert.equal(resolveLore(line.id, 'character', '阿六')?.id, a.id)
  assert.equal(resolveLore(line.id, 'item', '船夫'), undefined)
  assert.equal(lorePage(line.id, 'character', '%', 0, 40).items[0].id, a.id)
  assert.equal(lorePage(line.id, 'character', '那一夜', 0, 40).items[0].id, b.id)
  const page = lorePage(line.id, 'character', '船夫', 1, 1)
  assert.equal(page.total, 2)
  assert.equal(page.counts.character, 3)
  assert.equal(page.counts.rule, 3)
  assert.deepEqual(
    page.items.map((x) => x.id),
    [b.id],
  )
  assert.equal(lorePage(line.id, 'character', '船夫', 2, 1).items.length, 0)
})

test('private clippings round-trip without changing story history and reject invalid anchors', () => {
  const { book } = story()
  const first = archive(book.id, 1)
  const a = activeLine(book.id)
  const past = world(a)
  const second = archive(book.id, 2)
  const fork = atomic(() => forkLine(activeLine(book.id), first, past, '藏在旧信里', true))
  const snapshot = freezeLine(fork)
  const clipId = crypto.randomUUID()
  run(
    'INSERT INTO clippings(id,book_id,branch_id,chapter_id,revision,start,end,excerpt,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    clipId,
    book.id,
    fork.id,
    first.id,
    first.revision,
    0,
    2,
    first.content.slice(0, 2),
    new Date().toISOString(),
  )
  assert.equal(freezeLine(fork), snapshot)
  assert.equal(shelfBooks().find((x) => x.id === book.id)!.clipping_count, 1)
  const data = backup(book.id)
  const { imported } = importBackup(data)
  const copy = backup(String(imported[0].id)).works[0]
  assert.equal(copy.clippings.length, 1)
  const saved = copy.clippings[0]
  assert.notEqual(saved.id, clipId)
  assert.equal(
    saved.chapter_id,
    copy.chapters.find((x) => x.chapter_index === 1 && x.status === 'completed')!.id,
  )
  assert.equal(saved.branch_id, copy.books[0].active_branch_id)
  const before = shelfBooks().length
  const invalid = structuredClone(data)
  invalid.works[0].clippings[0].excerpt = '别处'
  assert.throws(() => importBackup(invalid), /书摘与原文不符/)
  invalid.works[0].clippings[0] = { ...data.works[0].clippings[0], chapter_id: second.id }
  assert.throws(() => importBackup(invalid), /书摘不在所选时间线/)
  assert.equal(shelfBooks().length, before)
  run('DELETE FROM books WHERE id=?', book.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM clippings WHERE id=?').pluck().get(clipId), 0)
  assert.equal(db.pragma('foreign_key_check').length, 0)
})
test('pre-clipping v2 backups remain readable', () => {
  const { book } = story()
  archive(book.id, 1)
  const data = backup(book.id)
  Reflect.deleteProperty(data.works[0], 'clippings')
  const imported = String(importBackup(data).imported[0].id)
  assert.equal(backup(imported).works[0].clippings.length, 0)
  assert.equal(workspace(imported).head_index, 1)
})

test('offline editions preserve the original timeline, intermediate versions, export and backup restore', async () => {
  const { once } = await import('node:events')
  const { createApp } = await import('../apps/server/src/http.js')
  const app = createApp(sandbox).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const addr = app.address()
  assert(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port + '/api/chapters/'
  const call = async (path: string, data?: object, status = 200) => {
    const response = await fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    const result = (await response.json()) as any
    assert.equal(response.status, status, result.error)
    return result
  }
  try {
    const { book } = story()
    const first = archive(book.id, 1),
      second = archive(book.id, 2)
    const source = {
      branch_id: first.branch_id,
      revision: 1,
      excerpt: first.content,
      start: 0,
      end: first.content.length,
      whole: true,
    }
    const draft = { ...source, title: '新章名', replacement: '😸\n第一版。' }
    await call(first.id + '/editions', { ...draft, revision: 99 }, 409)
    await call(first.id + '/editions', { ...draft, replacement: '  ' }, 400)
    await call(first.id + '/editions', { ...source, replacement: first.content }, 400)
    assert.equal(workspace(book.id).branches.length, 1)
    const a = row((await call(first.id + '/editions', draft, 201)).chapter_id)
    assert.equal(a.title, draft.title)
    assert.equal(a.word_count, 5)
    assert.equal(a.revision, 2)
    assert.equal(row(first.id).content, first.content)
    assert.equal(row(second.id).parent_chapter_id, first.id)
    await call(first.id + '/editions', draft, 409)
    const selection = {
      branch_id: a.branch_id,
      revision: 2,
      excerpt: '😸',
      start: 0,
      end: 2,
      replacement: '蓝猫',
    }
    await call(a.id + '/editions', { ...selection, excerpt: '😸'.slice(0, 1), end: 1 }, 400)
    const b = row((await call(a.id + '/editions', selection, 201)).chapter_id)
    assert.equal(b.content, '蓝猫\n第一版。')
    assert(asText(book.id, false).includes(b.content))
    assert(!asText(book.id, true, first.branch_id).includes(b.content))
    const copy = String(importBackup(backup(book.id)).imported[0].id)
    const c = workspace(copy).chapters[0]
    const history = await call(c.id + '/revisions')
    assert.deepEqual(
      history.map((x: any) => x.content),
      [a.content, first.content],
    )
    assert.equal(history[0].title, draft.title)
    const restore = await call(c.id + '/revisions/' + history[0].id + '/restore', {})
    assert(restore.pending)
    assert.equal(row(restore.chapter_id).content, a.content)
    const prior = await call(restore.chapter_id + '/revisions')
    assert.equal(prior[0].content, b.content)
    const orig = await call(restore.chapter_id + '/revisions/' + prior.at(-1).id + '/restore', {})
    assert.equal(row(orig.chapter_id).content, first.content)
    assert.equal(row(orig.chapter_id).status, 'completed')
    assert.equal(row(orig.chapter_id).summary, first.summary)
    assert.equal(db.pragma('foreign_key_check').length, 0)
  } finally {
    app.closeAllConnections()
    app.close()
  }
})
