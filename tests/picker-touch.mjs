import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { server, api } from './driver.mjs'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const driver = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const page = await driver.newPage({
    locale: 'zh-CN',
    isMobile: true,
    hasTouch: true,
    viewport: { width: 360, height: 770 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(90000)
  await page.goto(server + '/#/settings/style', { timeout: 90000 })
  const chooser = page.getByRole('combobox', { name: '创作提示词' })
  const menu = page.getByRole('listbox', { name: '创作提示词' })
  await chooser.tap()
  await menu.waitFor()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [320, 640],
    [360, 740],
    [360, 770],
    [390, 844],
    [414, 896],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width, height })
    const data = await menu.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const end = el.lastElementChild.getBoundingClientRect()
      return {
        overflow: el.scrollHeight - el.clientHeight,
        below: end.bottom - innerHeight,
        across: r.right - innerWidth,
        rows: el.childElementCount,
      }
    })
    assert.equal(data.rows, 9)
    assert(data.overflow <= 1 && data.below <= 1 && data.across <= 1, JSON.stringify([width, height, data]))
    console.log('PASS', width, height, '9 rows visible')
  }
  await page.setViewportSize({ width: 360, height: 770 })
  const head = page.locator('.choiceHead')
  const rect = await head.boundingBox()
  const session = await page.context().newCDPSession(page)
  for (const [type, dy] of [
    ['touchStart', 0],
    ['touchMove', 32],
    ['touchMove', 83],
    ['touchEnd', 83],
  ]) {
    await session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: rect.x + 80, y: rect.y + 21 + dy }],
    })
  }
  await menu.waitFor({ state: 'hidden', timeout: 10000 })
  assert.equal(await chooser.innerText(), '开书立项')
  await chooser.tap()
  await page.getByRole('option', { name: '阶段大事记' }).tap()
  assert.equal(await chooser.innerText(), '阶段大事记')
  await chooser.tap()
  await page.touchscreen.tap(6, 5)
  await menu.waitFor({ state: 'hidden', timeout: 10000 })
  assert.equal(await chooser.innerText(), '阶段大事记')
  console.log('PASS drag to dismiss, tap last option, dismiss by tapping backdrop')
  await page.goto(server + '/#/settings', { timeout: 90000 })
  await page.getByRole('button', { name: '添加模型' }).tap()
  const services = page.getByRole('combobox', { name: '联网查资料' })
  await services.tap()
  const choices = page.getByRole('listbox', { name: '联网查资料' })
  assert.equal(await choices.getByRole('option').count(), 13)
  assert(await choices.evaluate((e) => e.scrollHeight > e.clientHeight))
  await page.getByRole('button', { name: '搜网页' }).tap()
  await page.getByRole('option', { name: 'Exa 搜索' }).tap()
  assert.equal(await services.innerText(), 'Exa 搜索')
  await services.tap()
  await page.getByRole('button', { name: '查文献' }).tap()
  await page.getByRole('option', { name: '维基文库' }).tap()
  assert.equal(await services.innerText(), '维基文库')
  await services.tap()
  await page.getByRole('button', { name: '免密钥' }).tap()
  assert.equal(await choices.getByRole('option').count(), 5)
  await page.getByRole('option', { name: '维基数据' }).tap()
  assert.equal(await services.innerText(), '维基数据')
  console.log('PASS search filters, scrolling and selection with a touch viewport')
} finally {
  await driver.close()
}
