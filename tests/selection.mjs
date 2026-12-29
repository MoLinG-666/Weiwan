import { browser, api, server, dir } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const id = process.env.BOOK_ID || readFileSync(dir + '/book-id', 'utf8')
const data = await api('/books/' + id)
const original = data.branches.find((l) => !l.parent_id)
const branch = data.branches.find((l) => l.name.startsWith('潮下的盐灯'))
const w = await api('/books/' + id + '/branches/' + original.id + '/activate', 'POST')
const c = await api('/chapters/' + w.chapters[0].id)
const { page, button, driver, shot, check } = await browser()
try {
  await page.goto(server + '/#/book/' + id)
  await page.getByLabel('小说正文').waitFor()
  await button('目录').first().click()
  await page.locator('.tocItem').first().click()
  await page.waitForFunction(() => document.querySelector('.chapterNum')?.innerText.includes('1'))
  const article = page.getByLabel('小说正文')
  assert.equal(await article.textContent(), c.content)
  const font = await article.evaluate((el) => [
    getComputedStyle(el).fontWeight,
    getComputedStyle(el).lineHeight,
  ])
  assert.deepEqual(font, ['400', '40px'])
  await page.waitForTimeout(350)
  await shot('reader')
  const pick = async () => {
    const value = await article.evaluate((el) => {
      const nodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.length > 7)
      const range = new Range()
      range.setStart(nodes[0], 2)
      range.setEnd(nodes[1], 6)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
      return range.toString()
    })
    await page.getByRole('toolbar').waitFor()
    assert.equal(value, c.content.slice(2, 2 + value.length))
    return value
  }
  const excerpt = await pick()
  await shot('toolbar')
  await button('改写').click()
  assert.equal(await page.getByLabel('选段正文').inputValue(), excerpt)
  await button('精简重复内容').click()
  const outgoing = page.waitForResponse((r) => r.url().endsWith('excerpt-rewrite'), { timeout: 160000 })
  await button('预览改写').click()
  const result = await outgoing
  assert.equal(result.status(), 200)
  assert.equal((await result.json()).original, excerpt)
  await page.getByLabel('修改对照').waitFor()
  await shot('diff')
  await button('取消').click()
  await button('放弃修改').click()
  assert.equal(await article.textContent(), c.content)
  await pick()
  await button('摘录').click()
  await shot('excerpt-lore')
  await button('取消').click()
  await button('平行时间线').click()
  await shot('timeline')
  if (branch) {
    await page
      .locator('.timeline')
      .filter({ hasText: branch.name })
      .getByRole('button', { name: '切换', exact: true })
      .click()
    await page.locator('.chapterHeading h1').filter({ hasText: '盐灯' }).waitFor()
    await button('平行时间线').click()
    await page
      .locator('.timeline')
      .filter({ hasText: '初始时间线' })
      .getByRole('button', { name: '切换', exact: true })
      .click()
    await page.waitForFunction(() => document.querySelector('.lineName')?.textContent === '主线')
  }
  await check()
  console.log('PASS 选段跨段落定位、真实改写预览、取消不写入、切换时间线')
} finally {
  await driver.close()
}
