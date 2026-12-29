// Isolated storage and import stress test using deterministic data, no LLM calls.
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { Beat, Genesis, Generation, Preferences, Archive } from '@weiwan/shared'
const sandbox = mkdtempSync(join(tmpdir(), 'weiwan-scale-'))
process.env.NOVEL_DATA_DIR = sandbox
const { db, atomic, update } = await import('../apps/server/dist/db.js')
const {
  createBook,
  activeLine,
  chapterRefs,
  row,
  volumes,
  createChapter,
  world,
  bookInfo,
  shelfBooks,
  passages,
  workspace,
  lorePage,
  freezeLine,
} = await import('../apps/server/dist/repository.js')
const { freezeWorld, thawWorld } = await import('../apps/server/dist/snapshots.js')
const { backup, importBackup, asText } = await import('../apps/server/dist/backup.js')
const { applyArchive } = await import('../apps/server/dist/archive.js')
const { stateAfter } = await import('../apps/server/dist/branches.js')
const count = Number(process.env.STRESS_CHAPTERS || 500)
const sheet = Beat.parse({
  chapter_title: '靠港',
  core_conflict: '求生',
  beats: ['出海', '大雨', '归途'],
  featured_characters: ['船长'],
})
const draft = Genesis.parse({
  title: '长篇事务测试',
  synopsis: '驶向大陆',
  master_outline: '归途',
  world_rules: ['潮汐', '贸易', '交通'].map((name) => ({ name, static_profile: '规则' + name })),
  initial_characters: ['船长', '记者', '水手'].map((name) => ({ name, static_profile: '船员' + name })),
  first_volume: { title: '长途航海', outline: '按序寻访各港口', end_chapter: 500 },
  initial_chapters: [sheet, sheet, sheet],
})
const options = ['新港', '临时停靠', '抛锚'].map((title) => ({
  title,
  teaser: '能回来吗？',
  style_tag: '探索',
  planner_hint: '向东航行',
}))
try {
  const { book, chapters } = createBook(Preferences.parse({ user_premise: '环游世界' }), draft)
  const id = book.id
  const v = volumes(book.active_branch_id)[0]
  const content = '这段文字只用于测试数据库读写。'.repeat(190)
  let first,
    initial = freezeWorld(id, world(activeLine(id)))
  for (let n = 1; n <= count; n++) {
    const line = activeLine(id)
    const current = chapters[n - 1]?.id || createChapter(line, n, v.id, sheet)
    if (n === 1) first = current
    const data = Archive.parse({
      chapter_summary: '第' + n + '站。' + '抵达海港。'.repeat(36),
      timeline_marker: '第' + n + '日',
      character_updates: [
        { name: '船长', dynamic_state: '抵达第' + n + '港', knowledge_gained: ['解开线索' + n] },
      ],
      new_lore_entries: ['地点', '物品'].map((s, i) => ({
        category: i ? 'item' : 'location',
        name: s + n,
        static_profile: '记录相关事实与时间。'.repeat(7),
      })),
      foreshadowing_updates: {
        planted: [{ name: '线索' + n, static_profile: '来信编号' + n }],
        resolved: [],
      },
      next_branch_options: options,
      consistency_warnings: [],
    })
    atomic(() => {
      update(
        'chapters',
        {
          parent_chapter_id: line.head_chapter_id,
          before_json: initial,
          content,
          word_count: content.length,
        },
        'id=?',
        current,
      )
      applyArchive(line, row(current), book, Generation.parse({}), data)
    })
    initial = row(current).world_json
    if (n % 100 === 0) console.log('stored', n, 'chapters')
  }
  db.pragma('wal_checkpoint(TRUNCATE)')
  const line = activeLine(id)
  assert.equal(bookInfo(id).chapter_count, count)
  assert.equal(chapterRefs(line).length, Math.max(count, 3))
  assert.equal(world(line).lore.length, 6 + count * 3)
  assert.equal(stateAfter(line, row(first)).lore.length, 9)
  const shelf = shelfBooks(),
    desk = workspace(id)
  assert.equal(shelf[0].word_count, count * content.length)
  assert.equal(shelf[0].word_count, desk.book.word_count)
  assert.equal(shelf[0].chapter_count, count)
  assert.equal(desk.head_index, count)
  const small = lorePage(line.id, 'location', '', 0, 40)
  assert.equal(small.total, count)
  assert.equal(small.items.length, Math.min(40, count))
  const firstPage = passages(line, '数据库', count)
  assert.equal(firstPage.items.length, Math.min(20, count))
  assert.equal(firstPage.more, count > 20)
  if (firstPage.more)
    assert.equal(
      passages(line, '数据库', firstPage.items.at(-1).chapter_index - 1).items[0].chapter_index,
      count - 20,
    )
  assert.equal(asText(id, true).split('### 第 ').length - 1, count)
  console.log(
    'Payload bytes',
    ...Object.entries({ shelf, workspace: desk, lorePage: small }).map(
      ([name, value]) => name + '=' + Buffer.byteLength(JSON.stringify(value)),
    ),
  )
  const size = statSync(db.name).size
  const pack = JSON.stringify(backup(id))
  console.log('SQLite bytes', size, 'JSON bytes', Buffer.byteLength(pack))
  assert(Buffer.byteLength(pack) < 128 * 1024 * 1024)
  const copy = importBackup(JSON.parse(pack)).imported[0]
  const restored = activeLine(copy.id)
  assert.equal(bookInfo(copy.id).chapter_count, count)
  const current = world(restored),
    worldCopy = thawWorld(copy.id, row(restored.head_chapter_id).world_json)
  assert.equal(current.lore.length, count * 3 + 6)
  assert.deepEqual(current.lore, worldCopy.lore)
  assert.deepEqual(thawWorld(copy.id, freezeLine(restored)), current)
  assert.equal(current.lore.find((l) => l.name === '船长').knowledge.length, count)
  assert.equal(db.pragma('foreign_key_check').length, 0)
  console.log('PASS', count, 'chapters', current.lore.length, 'entities and historical state restored')
} finally {
  db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
