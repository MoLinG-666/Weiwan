import { server, api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const bookId = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
export async function stream(path, body, after) {
  const r = await fetch(server + '/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  assert(r.ok, r.ok ? '' : await r.text())
  assert.match(r.headers.get('Content-Type'), /event-stream/)
  const decoder = new TextDecoder()
  let buffer = '',
    result = '',
    current,
    task,
    texts = 0,
    finished = false
  const stages = []
  for await (const chunk of r.body) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const e = JSON.parse(line.slice(5))
      if (e.type === 'stage') {
        stages.push(e.stage)
        task = e.task_id
        console.log(e.stage, new Date().toISOString())
      }
      if (e.type === 'ready') {
        current = e.chapter_id
        result = e.content
      }
      if (e.type === 'text') {
        result += e.text
        texts++
        if (after) await after({ result, task, current })
      }
      if (e.type === 'failure') throw Error(e.message)
      if (e.type === 'finished') finished = true
    }
  }
  assert(finished, 'stream interrupted')
  const c = await api('/chapters/' + current)
  assert.equal(c.content, result)
  assert.equal(c.status, 'completed')
  assert.equal(c.options.length, 3)
  assert(c.summary && c.timeline_marker)
  console.log(
    c.chapter_index,
    c.title,
    c.word_count,
    '字，',
    texts,
    '段传输，',
    c.summary.length,
    '字摘要，',
    c.options.map((o) => o.title),
  )
  return { c, stages, texts }
}
if (!process.env.LIBRARY_ONLY)
  for (let i = 0; i < Number(process.env.CHAPTERS || 3); i++) {
    const w = await api('/books/' + bookId)
    const pending = w.chapters.find((x) => ['failed', 'paused', 'archive_failed'].includes(x.status))
    const { c, texts } = await stream(
      pending ? '/chapters/' + pending.id + '/resume/stream' : '/books/' + bookId + '/chapters/next/stream',
      { expectedBranchId: w.book.active_branch_id },
    )
    const snapshot = await api('/chapters/' + c.id + '/context-snapshot')
    assert(snapshot.messages.length === 2 && snapshot.input_estimate <= snapshot.budget)
    if (c.chapter_index > 1) {
      const last = await api('/chapters/' + c.parent_chapter_id)
      assert(snapshot.messages[1].content.includes(last.summary))
      assert(snapshot.messages[1].content.includes(last.content.slice(-120)))
    }
    if (!pending) assert(texts > 1)
    const lore = await api('/books/' + bookId + '/lore')
    console.log(
      '本章归档更新',
      lore.filter((l) => l.last_updated_chapter_id === c.id).map((l) => l.name),
      '使用',
      snapshot.usage,
    )
    assert(lore.some((l) => l.last_updated_chapter_id === c.id))
    writeFileSync(dir + '/chapter-' + c.chapter_index + '.json', JSON.stringify({ c, snapshot, lore }))
  }
