import { api, dir } from './driver.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
const id = process.env.PREFETCH_BOOK || readFileSync(dir + '/volume-id', 'utf8')
const path = '/books/' + id
const w = await api(path, 'PUT', { auto_prefetch_enabled: true })
const p = path + '/prefetch'
const head = w.chapters.find((c) => c.chapter_index === w.head_index)
const body = { expectedBranchId: w.book.active_branch_id, expectedHeadId: head.id }
const begin = await api(p, 'POST', body)
assert(['working', 'ready'].includes(begin.status))
const multiple = await api(p, 'POST', body)
assert.equal(multiple.id, begin.id)
const old = await api(path + '/lore')
let current = begin
for (let i = 0; i < 300 && current.status === 'working'; i++) {
  await wait(1500)
  current = await api(p)
}
assert.equal(current.status, 'ready', current.error)
assert.deepEqual(await api(path + '/lore'), old)
assert.equal((await api(path)).head_index, w.head_index)
console.log('PASS 多次触发复用同一预生成，尚未改变记忆与章节')
process.env.LIBRARY_ONLY = '1'
process.env.BOOK_ID = id
const { stream } = await import('./serial.mjs')
const { c, stages } = await stream(path + '/chapters/next/stream', body)
assert(!stages.includes('正在执笔创作'))
assert.equal(c.chapter_index, w.head_index + 1)
assert.equal((await api(p)).status, 'idle')
const next = await api(p, 'POST', { ...body, expectedHeadId: c.id })
assert.equal(next.status, 'working')
await api(p, 'DELETE')
assert.equal((await api(p)).status, 'idle')
await api(path, 'PUT', { auto_prefetch_enabled: false })
writeFileSync(dir + '/chapter-prefetch.json', JSON.stringify(c))
console.log('PASS 只归档一次，未重复执笔，取消下一次预生成')
