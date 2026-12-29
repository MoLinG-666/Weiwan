// Start reading while the model is still preparing the next chapter.
import { api, dir } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const id = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const path = '/books/' + id
process.env.BOOK_ID = id
process.env.LIBRARY_ONLY = '1'
const { stream } = await import('./serial.mjs')
const w = await api(path, 'PUT', { auto_prefetch_enabled: true })
const head = w.chapters.find((c) => c.chapter_index === w.head_index)
const body = { expectedHeadId: head.id, expectedBranchId: w.book.active_branch_id }
try {
  assert.equal((await api(path + '/prefetch', 'POST', body)).status, 'working')
  const { c, stages } = await stream(path + '/chapters/next/stream', body)
  assert.equal(c.chapter_index, w.head_index + 1)
  assert(stages.includes('正在接续预生成正文'))
  assert(!stages.includes('正在执笔创作'))
  assert.equal((await api(path + '/prefetch')).status, 'idle')
  assert.equal((await api('/chapters/' + c.id + '/context-snapshot')).attempts, 1)
  console.log('PASS 前台接管未完成的预生成，未重复启动写作，内容完整')
} finally {
  await api(path, 'PUT', { auto_prefetch_enabled: false })
}
