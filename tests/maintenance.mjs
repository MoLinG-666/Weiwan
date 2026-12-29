// Fill in missing plans on a previously exported book. Uses the live planner only.
import { api, dir } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const book = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const path = '/books/' + book
const before = await api(path)
const chapter = before.chapters.find((c) => c.chapter_index === before.head_index)
const old = await api('/chapters/' + chapter.id)
const lore = await api(path + '/lore')
process.env.BOOK_ID = book
process.env.LIBRARY_ONLY = '1'
const { stream } = await import('./serial.mjs')
const { c, stages, texts } = await stream('/chapters/' + chapter.id + '/maintenance/stream', {})
assert.equal(texts, 0)
assert.equal(c.content, old.content)
assert.equal(c.summary, old.summary)
assert.deepEqual(c.options, old.options)
assert.deepEqual(await api(path + '/lore'), lore)
const outline = await api(path + '/outlines')
assert(outline.chapters.length > 0 && outline.chapters.length <= 3, JSON.stringify(c.warnings))
assert(!stages.includes('正在归档本章记忆'))
console.log(
  'PASS 补充后续规划，正文与归档不变',
  outline.chapters.map((x) => x.beat_sheet.chapter_title),
)
