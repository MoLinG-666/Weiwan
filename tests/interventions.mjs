import { api, dir } from './driver.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
process.env.LIBRARY_ONLY = '1'
const { stream } = await import('./serial.mjs')
const id = process.env.MANUAL_BOOK || readFileSync(dir + '/pause-id', 'utf8')
const root = '/books/' + id
const initial = await api(root)
const original = initial.branches.find((b) => !b.parent_id)
const switchBack = () => api(root + '/branches/' + original.id + '/activate', 'POST')
const w = await switchBack()
const source = await api('/chapters/' + w.chapters[0].id)
const path = '/chapters/' + source.id
if (w.head_index === 1) {
  const newOptions = await api(path + '/branch-options/regenerate', 'POST', { expectedBranchId: original.id })
  assert.equal(newOptions.length, 3)
  assert.notDeepEqual(
    newOptions.map((x) => x.title),
    source.options.map((x) => x.title),
  )
  console.log(
    '新走向',
    newOptions.map((o) => o.title),
  )
  const directive = '让一名神秘的修表匠留下“青瓷”这个暗号，此后每逢他出场都用同一个暗号。'
  const { c: next } = await stream(root + '/chapters/next/stream', {
    interventionText: directive,
    scope: 'global_arc',
    branchOptionId: newOptions[0].id,
    expectedHeadId: source.id,
    expectedBranchId: original.id,
  })
  const snap = await api('/chapters/' + next.id + '/context-snapshot')
  assert(snap.messages[1].content.includes(newOptions[0].planner_hint))
  assert(snap.messages[1].content.includes(directive))
  assert.match(next.content, /青瓷/)
  assert.match(JSON.stringify(next.beat_sheet), /青瓷/)
  assert((await api(path)).options[0].selected)
  console.log('PASS 走向与长期指令一同进入细纲、正文')
}
if (!process.env.SKIP_REPLAY) {
  const start = 0,
    end = source.content.indexOf('\n')
  const excerpt = source.content.slice(start, end)
  const { c: replay } = await stream(path + '/fork-from-excerpt/stream', {
    start,
    end,
    revision: source.revision,
    excerpt,
    branch_id: original.id,
    instruction: '让一只三花猫叼着信出现，从这里更改整个故事的走向。',
  })
  assert(replay.content.startsWith(excerpt))
  assert.match(replay.content, /三花猫/)
  const snap = await api('/chapters/' + replay.id + '/context-snapshot')
  assert(!snap.messages[1].content.includes('青瓷'))
  assert(!snap.messages[1].content.includes(source.content.slice(-95)))
  assert.equal(replay.parent_chapter_id, null)
  console.log('PASS 保留前缀、排除被截断的旧正文与后续长期指令')
  await switchBack()
}
if (!process.env.SKIP_REWRITE) {
  const { c } = await stream(path + '/rewrite/stream', {
    mode: 'rewrite',
    instruction: '开场写邮差撑着一把黄纸伞，其余核心悬念延后揭晓。',
  })
  assert.match(c.content, /黄纸伞/)
  assert.equal(c.revision, 2)
  assert.equal((await api('/chapters/' + c.id + '/revisions'))[0].content, source.content)
  console.log('PASS 整章重写保留快照')
  writeFileSync(dir + '/rewritten.json', JSON.stringify(c))
  await switchBack()
}
