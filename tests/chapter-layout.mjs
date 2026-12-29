// Run against a fresh local test library, with no models configured.
import { api, browser, server } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const sample = JSON.parse(readFileSync('apps/web/public/samples/Tomorrow.json', 'utf8'))
const work = sample.works[0]
const last = work.chapters.find((c) => c.chapter_index === 3)
last.warnings_json = JSON.stringify(Array.from({ length: 7 }, (_, i) => '校阅提示 ' + (i + 1)))
const book = (await api('/books/import', 'POST', sample)).imported[0]
const { page, driver, button, shot, check, errors } = await browser()
page.setDefaultTimeout(45000)
try {
  await page.setViewportSize({ width: 320, height: 688 })
  await page.goto(server + '/#/book/' + book.id)
  await page.locator('.prose').waitFor()
  await button('目录').first().click()
  await page.locator('.tocItem').nth(2).click()
  await page.locator('.instructions').or(page.getByText('书页未能打开')).waitFor()
  assert.deepEqual(errors, [])
  await page.locator('.instructions').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
  const top = () => page.evaluate(() => window.scrollTo(0, 0))
  const bottom = () => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  async function measure() {
    return page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      const buttons = (selector) =>
        [...document.querySelectorAll(selector)].map((el) => {
          const { y, height, width } = el.getBoundingClientRect()
          return [y + height / 2, width, height, el.scrollWidth - el.clientWidth]
        })
      const plate = rect('.chapterPlate')
      const row = rect('.chapterNum')
      const tools = rect('.chapterTools')
      const review = rect('.review')
      const nav = rect('.readNav')
      return {
        width: innerWidth,
        overflow: document.documentElement.scrollWidth - innerWidth,
        header: Math.round(rect('.chapterHeading').height),
        actions: buttons('.chapterNum button'),
        plateGap: plate.top - row.bottom,
        footer: Math.round(review.bottom - tools.top),
        tools: buttons('.chapterTools button'),
        aboveBar: Math.round(nav.top - review.bottom),
      }
    })
  }
  const sameRow = (group) => {
    for (const [y, width, height, overflow] of group) {
      assert(Math.abs(y - group[0][0]) < 1)
      assert(width >= 44 && height >= 36 && overflow <= 1)
    }
  }
  for (const width of [320, 360, 390, 430, 640, 641, 800, 1366]) {
    await page.setViewportSize({ width, height: width === 320 ? 688 : width > 640 ? 900 : 844 })
    await top()
    await page.waitForTimeout(180)
    if ([320, 390, 1366].includes(width)) await shot('header-' + width)
    await bottom()
    await page.waitForTimeout(250)
    if ([320, 390, 1366].includes(width)) await shot('footer-' + width)
    const m = await measure()
    console.log('Layout', width, 'heading', m.header, 'tools and tips', m.footer)
    assert.equal(m.overflow, 0)
    assert.equal(m.actions.length, 2)
    assert.equal(m.tools.length, 4)
    sameRow(m.actions)
    sameRow(m.tools)
    assert(m.tools.every(([, , height]) => height >= 44))
    assert(m.plateGap >= 0 && m.footer <= 110)
    if (width <= 800) assert(m.aboveBar >= 0)
    assert.deepEqual(
      await page.locator('.chapterTools button').allInnerTexts(),
      width <= 640 ? ['修改', '版本', '重写', '分叉'] : ['修改本章', '版本快照', '重写本章', '创建平行线'],
    )
  }
  await page.setViewportSize({ width: 320, height: 688 })
  await bottom()
  await page.locator('.review summary').click()
  await bottom()
  await page.waitForTimeout(250)
  assert.equal(await page.locator('.review[open] p').count(), 7)
  await shot('expanded')
  await page.locator('.review summary').click()
  for (const name of ['修改本章', '版本快照', '重写本章', '创建平行线']) {
    await button(name).click()
    await page.locator('dialog[open]').waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: '关闭' }).click()
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
  }
  await button('排版').click()
  await button('暗夜').click()
  await page.locator('dialog[open]').getByRole('button', { name: '关闭' }).click()
  await page.locator('.reader.theme-night').waitFor()
  await top()
  await button('修改').click()
  const title = '她在银杏车站等那趟再也不会来的末班车'
  await page.getByLabel('章名', { exact: true }).fill(title)
  await button('保存新版').click()
  await page.getByRole('heading', { name: title }).waitFor()
  await page.locator('.chapterTools button').nth(2).waitFor({ state: 'detached' })
  await page.getByText(/已保存新版，原稿可在/).waitFor({ state: 'hidden' })
  await top()
  await page.waitForTimeout(450)
  await shot('long-title')
  assert(
    await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      return (
        rect('.chapterHeading h1').bottom <= rect('.chapterPlate').top &&
        rect('.chapterOrdinal').right < rect('.chapterActions').left
      )
    }),
  )
  await bottom()
  await page.waitForTimeout(400)
  await shot('draft')
  assert.deepEqual(await page.locator('.chapterTools button').allInnerTexts(), ['修改本章', '版本快照'])
  assert.equal(await page.locator('.review').count(), 0)
  assert(
    await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      return rect('.chapterTools').bottom <= rect('.floatTools').top
    }),
  )
  await button('版本快照').click()
  await page.locator('dialog summary').first().waitFor()
  await check()
  console.log('PASS chapter actions, compact footer, warnings, dialogs')
} catch (e) {
  await shot('failed')
  throw e
} finally {
  await driver.close()
}
