import { test, after } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Beat, Genesis, Preferences, Generation } from '@weiwan/shared'
import type { Model } from '../apps/server/src/profiles.js'
const folder = mkdtempSync(join(tmpdir(), 'weiwan-inputs-'))
process.env.NOVEL_DATA_DIR = folder
const { db, run, update, atomic } = await import('../apps/server/src/db.js')
const { createBook, activeLine, bookInfo, createChapter, row, volumes } =
  await import('../apps/server/src/repository.js')
const { writerContext, plan } = await import('../apps/server/src/context.js')
const { now, uid } = await import('../apps/server/src/config.js')
after(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})
const model: Model = {
  id: 'test',
  model_name: 'Test',
  name: '试验',
  base_url: 'http://localhost',
  temperature: 0.7,
  top_p: 1,
  max_tokens: 4096,
  context_limit: 32000,
  roles: ['writer'],
  json_mode: true,
  reasoning_effort: 'auto',
  reasoning_protocol: 'auto',
  web_search: 'off',
}
const beat = Beat.parse({
  chapter_title: '石桥上',
  scene_opening: '夜半',
  featured_characters: ['阿城'],
  beats: ['赴约', '遇雨', '等人'],
  core_conflict: '约会的对象并未出现',
})
const fixture = Genesis.parse({
  title: '雾中城',
  synopsis: '夜里有人来过。',
  master_outline: '寻回信物',
  world_rules: ['水', '火', '土'].map((name) => ({ name, static_profile: '规则' })),
  initial_characters: ['阿城', '阿雨', '阿安'].map((name) => ({ name, static_profile: '朋友' })),
  first_volume: { title: '等候', outline: '夜间约会', end_chapter: 30 },
  initial_chapters: [beat, beat, beat],
})
const book = createBook(Preferences.parse({ user_premise: '夜间相会' }), fixture)
const line = activeLine(book.book.id)
const volume = volumes(line.id)[0]
const saved = atomic(() => {
  let parent: string | null = null
  for (let n = 1; n <= 20; n++) {
    const id = book.chapters[n - 1]?.id || createChapter(line, n, volume.id, beat)
    update(
      'chapters',
      {
        parent_chapter_id: parent,
        status: 'completed',
        summary: '第 ' + n + ' 天在桥上相遇。',
        content: '天色暗了下来。',
      },
      'id=?',
      id,
    )
    parent = id
  }
  update('branches', { head_chapter_id: parent }, 'id=?', line.id)
  return createChapter(line, 21, volume.id, beat)
})
test('before the first digest, chapter 21 still has all of chapters 1 to 20', () => {
  const snap = writerContext(
    model,
    bookInfo(book.book.id),
    activeLine(book.book.id),
    row(saved),
    beat,
    Generation.parse({}),
  )
  const contents = snap.messages[1].content
  for (let i = 1; i <= 20; i++) assert.equal(contents.split('第 ' + i + ' 天在桥上相遇。').length, 2)
  assert(snap.layers.find((l) => l.name === '待压缩的早期摘要')?.content.includes('第 5 天'))
  assert(snap.layers.find((l) => l.name === '近期摘要')?.content.includes('第 6 天'))
})
test('a hand-edited beat remains authoritative in the absence of a new instruction', async () => {
  run(
    "INSERT INTO interventions(id,book_id,branch_id,scope,instruction,status,created_at) VALUES(?,?,?,'global_arc',?,'applied',?)",
    uid(),
    book.book.id,
    line.id,
    '长期等待',
    now(),
  )
  const current = activeLine(book.book.id)
  const sheet = await plan(current, row(saved), Generation.parse({}), new AbortController().signal)
  assert.deepEqual(sheet, beat)
  const snap = writerContext(model, bookInfo(book.book.id), current, row(saved), sheet, Generation.parse({}))
  assert(snap.messages[1].content.includes('长期等待'))
})
test('even a minimal custom template includes mandatory beat, direction and continuation', () => {
  run("UPDATE prompt_templates SET content=? WHERE template_key='writer_user'", '简短一些。')
  const snap = writerContext(
    model,
    bookInfo(book.book.id),
    activeLine(book.book.id),
    row(saved),
    beat,
    Generation.parse({ interventionText: '安排一只纸鹤' }),
  )
  for (const fragment of ['石桥上', '安排一只纸鹤', '天色暗了下来。'])
    assert(snap.messages[1].content.includes(fragment))
  assert(!snap.layers.some((l) => l.name === '近期摘要'))
})
