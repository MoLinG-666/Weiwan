import { api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
process.env.LIBRARY_ONLY = '1'
const { stream } = await import('./serial.mjs')
const book = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const root = '/books/' + book
const w = await api(root)
const original = w.branches.find((b) => !b.parent_id)
const switchTo = (id) => api(root + '/branches/' + id + '/activate', 'POST')
const line = await switchTo(original.id)
const source = await api('/chapters/' + line.chapters[0].id)
const baseLore = await api(root + '/lore')
const posterity = baseLore.filter((e) => e.first_seen_chapter_id === line.chapters[2].id)
const path = '/chapters/' + source.id
const start = 0,
  end = source.content.indexOf('\n')
const selection = {
  start,
  end,
  excerpt: source.content.slice(start, end),
  revision: source.revision,
  branch_id: original.id,
}
const instruction = '保留事件与人称，让环境的潮湿和邮差的动作更具体，压缩为两个短句。'
if (!process.env.SKIP_LOCAL) {
  const draft = await api(path + '/excerpt-rewrite', 'POST', { ...selection, instruction })
  assert.equal(draft.original, selection.excerpt)
  assert.notEqual(draft.replacement, draft.original)
  assert.equal((await api(path)).content, source.content)
  console.log('改写预览', draft)
  const { c: edited } = await stream(path + '/excerpt-rewrite/confirm/stream', {
    ...selection,
    instruction,
    replacement: draft.replacement,
  })
  assert.equal(edited.content, draft.replacement + source.content.slice(end))
  const editedLine = await api(root)
  assert.notEqual(editedLine.book.active_branch_id, original.id)
  assert.equal(editedLine.head_index, 1)
  const editedLore = await api(root + '/lore')
  assert(!editedLore.some((e) => posterity.some((l) => l.id === e.id)))
  const versions = await api('/chapters/' + edited.id + '/revisions')
  assert.equal(versions[0].content, source.content)
  const restored = await api('/chapters/' + edited.id + '/revisions/' + versions[0].id + '/restore', 'POST')
  const recovered = await api('/chapters/' + restored.chapter_id)
  assert.equal(recovered.content, source.content)
  assert.equal(recovered.summary, source.summary)
  assert.deepEqual(
    recovered.options.map((o) => o.title),
    source.options.map((o) => o.title),
  )
  const starting = JSON.parse(readFileSync(dir + '/chapter-1.json', 'utf8')).lore
  assert.deepEqual(
    (await api(root + '/lore')).map((o) => [o.id, o.dynamic_state]),
    starting.map((o) => [o.id, o.dynamic_state]),
  )
  console.log('PASS 仅选段变化，恢复正文、摘要、角色状态、走向')
  await switchTo(original.id)
  assert.deepEqual(baseLore, await api(root + '/lore'))
}
if (!process.env.SKIP_FORK) {
  const directive =
    '下一章让许汀在原地收到一把刻着“盐灯”二字的钥匙，以一次安静的试探收尾，暂时不要进入铸币室。'
  const { c: other } = await stream(path + '/rewrite/stream', {
    mode: 'fork',
    instruction: directive,
    branchName: '潮下的盐灯',
    expectedBranchId: original.id,
  })
  assert.equal(other.parent_chapter_id, source.id)
  assert.equal(other.chapter_index, 2)
  assert.match(other.content, /盐灯/)
  assert.match(JSON.stringify(other.beat_sheet), /盐灯/)
  const snap = await api('/chapters/' + other.id + '/context-snapshot')
  assert(snap.messages[1].content.includes(directive))
  assert(!(await api(root + '/lore')).some((e) => posterity.some((l) => l.id === e.id)))
  writeFileSync(dir + '/branch.json', JSON.stringify(other))
  await switchTo(original.id)
  assert.deepEqual(baseLore, await api(root + '/lore'))
  console.log('PASS 指令写入细纲和正文，分支记忆互相隔离')
}
