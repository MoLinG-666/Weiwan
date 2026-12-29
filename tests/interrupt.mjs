import { server, api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const draft = JSON.parse(readFileSync(process.env.TEST_DRAFT || dir + '/draft.json', 'utf8'))
const prefs = { user_premise: draft.synopsis, genre: '悬疑', target_chapter_words: 750 }
const w = await api('/books/genesis/confirm', 'POST', {
  draft: { ...draft, title: draft.title + ' · 中断恢复测试' },
  preferences: prefs,
})
writeFileSync(dir + '/pause-id', w.book.id)
const res = await fetch(server + '/api/books/' + w.book.id + '/chapters/next/stream', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
})
const decoder = new TextDecoder()
let task,
  rest = '',
  text = '',
  requested = false,
  checkedBusy = false
for await (const chunk of res.body) {
  rest += decoder.decode(chunk, { stream: true })
  const lines = rest.split('\n')
  rest = lines.pop()
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const e = JSON.parse(line.slice(5))
    if (e.type === 'stage') task = e.task_id
    if (task && !checkedBusy) {
      const repeat = await fetch(server + '/api/books/' + w.book.id + '/chapters/next/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      assert.equal(repeat.status, 409)
      checkedBusy = true
    }
    if (e.type === 'text') text += e.text
    if (text.length > 55 && !requested) {
      requested = true
      await api('/tasks/' + task + '/stop', 'POST')
    }
    if (e.type === 'failure') console.log(e.message)
  }
}
const c = await api('/chapters/' + w.chapters[0].id)
assert.equal(c.content, text)
assert(c.content.length > 55)
console.log('partial', c.status, c.word_count)
assert(['paused', 'archive_failed'].includes(c.status))
const snap = await api('/books/' + w.book.id)
assert.equal(snap.head_index, 0)
process.env.LIBRARY_ONLY = '1'
process.env.BOOK_ID = w.book.id
const { stream } = await import('./serial.mjs')
const recovered = await stream('/chapters/' + c.id + '/resume/stream', {})
assert(recovered.c.content.startsWith(text))
assert.equal((await api('/books/' + w.book.id)).head_index, 1)
console.log('PASS 保留断点，并发保护、重试成功')
