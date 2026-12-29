import { browser, server, api, dir } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const id = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const path = '/books/' + id
const w = await api(path)
const { driver, page, button, check, shot } = await browser()
try {
  const instruction = '让主人公在本章发现一张印有「银杏车站」的车票，以此推动调查。'
  await page.goto(server + '/#/book/' + id)
  await page.locator('.prose').waitFor()
  await button('目录').first().click()
  await page
    .locator('.tocItem')
    .nth(w.head_index - 1)
    .click()
  await page.getByLabel('导演干预').fill(instruction)
  await page.getByRole('combobox', { name: '干预范围' }).click()
  await page.getByRole('option', { name: '长期主线', exact: true }).click()
  await shot('intervention')
  const sent = page.waitForRequest((req) => req.url().endsWith('/chapters/next/stream'))
  await button('按指令追更').click()
  const data = (await sent).postDataJSON()
  assert.equal(data.interventionText, instruction)
  assert.equal(data.scope, 'global_arc')
  await page.waitForFunction(
    (n) =>
      document.querySelector('.chapterNum')?.textContent.includes(n) &&
      document.querySelectorAll('.options button').length === 3,
    String(w.head_index + 1),
    { timeout: 600000 },
  )
  const next = await api(path)
  const c = await api('/chapters/' + next.chapters[next.head_index - 1].id)
  assert.equal(next.head_index, w.head_index + 1)
  assert(JSON.stringify(c.beat_sheet).includes('银杏车站'))
  assert(c.content.includes('银杏车站'))
  assert((await api(path + '/outlines')).goals.some((g) => g.instruction === instruction))
  assert.equal(await page.getByLabel('导演干预').inputValue(), '')
  console.log(
    'PASS 追更按钮带入指定范围、指令进入章纲、正文和长期目标',
    c.word_count,
    c.summary.length,
    c.options.length,
  )
  await check()
} finally {
  await driver.close()
}
