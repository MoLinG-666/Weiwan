// Exercise real rolling outlines, volume transitions and long-term instructions.
import { api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
process.env.LIBRARY_ONLY = '1'
process.env.BOOK_ID = process.env.SERIAL_BOOK || readFileSync(dir + '/book-id', 'utf8')
const { stream } = await import('./serial.mjs')
let id = process.env.SERIAL_BOOK
if (!id) {
  const draft = JSON.parse(readFileSync(process.env.TEST_DRAFT || dir + '/draft.json', 'utf8'))
  draft.first_volume.end_chapter = 3
  draft.title += ' · 换卷测试'
  const prefs = { user_premise: draft.synopsis, genre: '悬疑', target_chapter_words: 650 }
  const w = await api('/books/genesis/confirm', 'POST', { draft, preferences: prefs })
  id = w.book.id
  writeFileSync(dir + '/volume-id', id)
}
const path = '/books/' + id
let w = await api(path)
const original = await api(path + '/outlines')
const people = await api(path + '/lore')
const lock = people.find((l) => l.category === 'character')
await api(path + '/lore/' + lock.id, 'PUT', { user_locked: true })
const goal = '让一道海关的蓝色封条成为贯穿全卷的线索。'
for (let i = w.head_index + 1; i <= Number(process.env.TO_CHAPTER || 4); i++) {
  const pending = w.chapters.find((x) => ['paused', 'archive_failed', 'failed'].includes(x.status))
  const { c } = await stream(
    pending ? '/chapters/' + pending.id + '/resume/stream' : path + '/chapters/next/stream',
    i === 2 ? { scope: 'global_arc', interventionText: goal } : {},
  )
  const outline = await api(path + '/outlines')
  w = await api(path)
  console.log('卷纲数量', w.volumes.length, '草纲数量', outline.chapters.length, '警告', c.warnings)
  assert(outline.chapters.length >= 1 && outline.chapters.length <= 3)
  assert.equal((await api(path + '/lore')).find((x) => x.id === lock.id).dynamic_state, lock.dynamic_state)
  if (i === 2) {
    assert.equal(outline.volumes.length, 2)
    assert.notEqual(outline.volumes[0].outline, original.volumes[0].outline)
    assert(outline.goals.some((g) => g.instruction === goal))
  }
  if (i >= 3)
    assert((await api('/chapters/' + c.id + '/context-snapshot')).messages[1].content.includes(goal))
  if (i === 4) assert.equal(c.volume_index, 2)
  if (i >= 21) assert(outline.digests.length > 0)
}
console.log('PASS 卷末衔接、锁定、长线指令与滚动章纲')
