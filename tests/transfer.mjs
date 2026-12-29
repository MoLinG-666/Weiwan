import { server, api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const id = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const root = '/books/' + id
const original = await api(root)
const path = root + '/export?format='
const backup = await api(path + 'json')
assert.equal(backup.works.length, 1)
const raw = JSON.stringify(backup)
assert(!raw.includes('api_key') && !raw.includes('local.key'))
const source = backup.works[0]
console.log(
  'size',
  raw.length,
  'chapter count',
  source.chapters.length,
  'versions',
  source.chapter_revisions.length,
)
writeFileSync(dir + '/book-backup.json', raw)
for (const type of ['txt', 'md']) {
  const selected = original.branches.find((l) => !l.parent_id)
  const response = await fetch(server + '/api' + path + type + '&branch=' + selected.id)
  assert(response.ok)
  assert(response.headers.get('content-disposition')?.includes('attachment'))
  const data = await response.text()
  assert(data.includes(original.book.title))
  assert(!data.includes('盐灯'))
  if (type === 'md') assert(data.includes('### 第 1 章'))
  writeFileSync(dir + '/book.' + type, data)
}
const active = await api('/books/import', 'POST', backup)
const copyRoot = '/books/' + active.imported[0].id
assert.notEqual(copyRoot, root)
const copy = await api(copyRoot)
assert.equal(copy.chapters.length, original.chapters.length)
assert.equal(copy.branches.length, original.branches.length)
const restored = (await api(copyRoot + '/export?format=json')).works[0]
for (const [k, v] of Object.entries(source)) assert.equal(restored[k].length, v.length, k)
assert.deepEqual(
  restored.chapters.map((c) => c.content),
  source.chapters.map((c) => c.content),
)
assert.deepEqual(
  restored.lore_entries.map((c) => c.dynamic_state),
  source.lore_entries.map((c) => c.dynamic_state),
)
assert.deepEqual(
  restored.chapter_revisions.map((c) => c.content),
  source.chapter_revisions.map((c) => c.content),
)
assert.deepEqual(
  restored.branch_options.map((c) => c.title),
  source.branch_options.map((c) => c.title),
)
for (const branch of copy.branches) {
  const selected = await api(copyRoot + '/branches/' + branch.id + '/activate', 'POST')
  assert.equal(selected.book.active_branch_id, branch.id)
  if (branch.head_chapter_id) {
    const last = await api('/chapters/' + branch.head_chapter_id)
    assert(last.content.length && last.summary)
    const revs = await api('/chapters/' + last.id + '/revisions')
    if (revs.length) {
      const next = await api('/chapters/' + last.id + '/revisions/' + revs[0].id + '/restore', 'POST')
      assert.equal((await api('/chapters/' + next.chapter_id)).content, revs[0].content)
    }
  }
}
console.log('PASS 重映射主键、各时间线与历史版本均可读取和恢复')
const invalid = structuredClone(backup)
invalid.works.push(structuredClone(source))
invalid.works[1].chapters[0].parent_chapter_id = source.chapters[0].id
let before = (await api('/books')).length
const fail = await fetch(server + '/api/books/import', {
  method: 'POST',
  body: JSON.stringify(invalid),
  headers: { 'Content-Type': 'application/json' },
})
assert.equal(fail.status, 400)
assert.equal((await api('/books')).length, before)
await api(copyRoot, 'DELETE')
assert.equal((await api('/books')).length, before - 1)
console.log('PASS 损坏备份整体回滚，导入副本删除不影响原书')
const all = await api('/backup')
assert(all.preferences && all.works.length >= 1 && !JSON.stringify(all).includes('api_key'))
const result = await api('/books/import', 'POST', all)
assert.equal(result.imported.length, all.works.length)
for (const entry of result.imported) await api('/books/' + entry.id, 'DELETE')
console.log('PASS 全库备份往返，书籍数', all.works.length)
