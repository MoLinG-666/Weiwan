// Run against an empty, isolated book store. All model requests stay on loopback.
import { api, browser, server } from './driver.mjs'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const sample = JSON.parse(readFileSync('apps/web/public/samples/Tomorrow.json', 'utf8'))
const book = (await api('/books/import', 'POST', sample)).imported[0]
const root = '/books/' + book.id
const main = await api(root)
const path = '/chapters/' + main.chapters[0].id
const first = await api(path)
const source = sample.works[0]
const chapter = source.chapters.find((c) => c.chapter_index === 1)
const edited = '天黑之前，照相馆的钟先停了。\n' + first.content
let drafts = [],
  requests = []
const local = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  requests.push(body.messages)
  const outline = raw.includes('严格返回章数')
  const result = outline
    ? { chapters: source.chapters.slice(1, 3).map((c) => JSON.parse(c.beat_sheet_json)) }
    : {
        chapter_summary: chapter.summary,
        timeline_marker: chapter.timeline_marker,
        character_updates: [],
        new_lore_entries: [],
        foreshadowing_updates: { resolved: [], planted: [] },
        consistency_warnings: [],
        next_branch_options: source.branch_options.filter((o) => o.source_chapter_id === chapter.id),
      }
  const content = body.response_format ? JSON.stringify(result) : drafts.shift()
  if (!content) {
    res.writeHead(400).end()
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] }) +
      '\n\ndata: [DONE]\n\n',
  )
})
local.listen(0, '127.0.0.1')
await once(local, 'listening')
const { driver, page, button, check, shot } = await browser()
page.setDefaultTimeout(55000)
async function snap(name) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(250)
  await shot(name)
  assert.equal(
    await page.evaluate(() =>
      [...document.querySelectorAll('dialog[open] .dialogBody,.edition,.editionFoot')].every(
        (e) => e.scrollWidth <= e.clientWidth + 2,
      ),
    ),
    true,
  )
}
async function select() {
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    const el = document.querySelector('.prose')
    const t = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.length > 6)
    const range = new Range()
    range.setStart(t, 0)
    range.setEnd(t, 6)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
  })
  await button('改写').click()
}
const prose = page.locator('.prose')
const match = async (value) =>
  page.waitForFunction((s) => document.querySelector('.prose:not(.streaming)')?.textContent === s, value)
try {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(server + '/#/book/' + book.id)
  await match(first.content)
  await button('修改').click()
  await page.getByLabel('章名', { exact: true }).fill('照相馆停摆的那天')
  await page.getByLabel('本章正文').fill(edited)
  await snap('manual')
  await button('取消').click()
  await page.getByRole('dialog', { name: '放弃本次修改？' }).getByText('取消').click()
  await button('保存新版').click()
  await match(edited)
  await page.reload()
  await match(edited)
  await button('版本快照').click()
  await page.locator('dialog summary').first().click()
  await snap('history')
  assert.equal(await page.locator('.revision').textContent(), first.content)
  await button('恢复此版本').click()
  await match(first.content)
  assert.equal(requests.length, 0)
  console.log('PASS manual edit offline, title, cancel protection, reload, snapshot restore')
  await api('/llm-profiles', 'POST', {
    name: '本地校稿',
    model_name: 'fixture',
    base_url: 'http://127.0.0.1:' + local.address().port + '/v1',
    roles: ['writer', 'planner', 'archivist'],
    max_tokens: 8192,
    context_limit: 64000,
    temperature: 0.5,
    top_p: 1,
  })
  await page.reload()
  await match(first.content)
  await select()
  const excerpt = await page.getByLabel('选段正文').inputValue()
  const revised = '雨停了，'
  const composed = first.content.replace(excerpt, revised)
  await page.getByLabel('选段正文').fill('窗外在下雨。')
  await page.getByLabel('修改意见').fill('改成雨刚停的场景')
  drafts.push(revised)
  await button('预览改写').click()
  await button('撤回模型修改').waitFor()
  assert(JSON.stringify(requests[0]).includes('窗外在下雨。'))
  await button('撤回模型修改').click()
  assert.equal(await page.getByLabel('选段正文').inputValue(), '窗外在下雨。')
  await page.getByLabel('选段正文').fill(revised)
  await button('保存新版').click()
  await match(composed)
  console.log('PASS selection, model sees current text, undo and preserving surrounding prose')
  await button('修改本章').click()
  await button('让模型修改').click()
  await page.getByLabel('修改意见').fill('把第一句话换成钟停了，后面的内容保持原样。')
  await button('预览改写').scrollIntoViewIfNeeded()
  await snap('instruction')
  drafts.push(edited)
  await button('预览改写').click()
  await button('撤回模型修改').waitFor()
  assert(JSON.stringify(requests[1]).includes('本章全文'))
  assert(requests[1].some((m) => m.content.includes(composed)))
  await snap('compare')
  for (const width of [320, 1366]) {
    await page.setViewportSize({ width, height: width === 320 ? 716 : 900 })
    await snap('compare-' + width)
  }
  assert.equal(await page.locator('dialog[open]').count(), 1)
  await button('手动修改').click()
  const final = edited.replace('天黑之前', '夜幕降临之前')
  await page.getByLabel('本章正文').fill(final)
  await page.getByRole('switch', { name: '同时归档记忆' }).click()
  await button('保存并归档').click()
  await match(final)
  await button('重写本章').waitFor()
  assert.equal((await api(root)).head_index, 1)
  assert(requests[2].some((m) => m.content.includes(final)))
  assert.equal(await prose.textContent(), final)
  assert.equal(
    (await api(root)).branches.find((b) => b.id === main.book.active_branch_id).head_chapter_id,
    main.branches[0].head_chapter_id,
  )
  await check()
  console.log(
    'PASS full chapter model preview, manual refinement, archive exact text and original timeline retained',
  )
} catch (e) {
  await shot('failed')
  throw e
} finally {
  local.closeAllConnections()
  local.close()
  await driver.close()
}
