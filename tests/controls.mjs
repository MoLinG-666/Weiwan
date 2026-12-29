// Only use an empty, disposable library. No model requests are made.
import { browser, server, api } from './driver.mjs'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, button, shot, check, driver } = await browser()
page.setDefaultTimeout(90000)
const box = (name) => page.getByRole('combobox', { name, exact: true })
const option = (name) => page.getByRole('option', { name, exact: true })
const size = (width = 360, height = 770) => page.setViewportSize({ width, height })
const snap = async (label) => {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(350)
  const fail = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.global .wrap,.choicePage,.choiceHead,.choiceList,.dialogBody,.dialogInner,.povChoices,.toneChoices,.wordsControl,.countStepper,.writingFields,.field,.optionsInfo,.settingsPage nav,.modelActions,.shelfHead,.storyBasics,.genrePlates,.readNav',
      ),
    ]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className + ' ' + el.scrollWidth + '/' + el.clientWidth),
  )
  await shot(label)
  assert.deepEqual(fail, [], label)
  assert.equal(await page.locator('select').count(), 0)
}
try {
  await size()
  let release
  const gate = new Promise((done) => {
    release = done
  })
  await page.route(
    '**/api/books?view=shelf',
    async (r) => {
      await gate
      await r.continue()
    },
    { times: 1 },
  )
  await page.goto(server, { waitUntil: 'commit' })
  try {
    const spread = page.locator('#arrival img')
    await spread.evaluate((el) => el.decode())
    assert(await spread.isVisible())
    await shot('01-launch')
  } finally {
    release()
  }
  await page.locator('#arrival').waitFor({ state: 'detached' })
  await page.getByLabel('一句话灵感').waitFor()
  await snap('02-open')
  await page.getByRole('link', { name: '灵感开书' }).click()
  await button('悬疑').click()
  await page.getByText('创作偏好', { exact: true }).click()
  await page.waitForTimeout(850)
  await button('第一人称').click()
  await button('增加 500 字').click()
  const count = page.getByLabel('单章目标字数')
  assert.equal(await count.inputValue(), '3500')
  await button('1500').click()
  assert.equal(await count.inputValue(), '1500')
  await button('紧张').click()
  await button('冷峻').click()
  await page
    .locator('.writingOptions')
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await snap('03-prefs')
  await button('减少 500 字').click()
  assert.equal(await count.inputValue(), '1000')
  await count.fill('2700')
  await button('紧张').click()
  assert.equal(await page.getByLabel(/情感基调/).inputValue(), '冷峻')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByRole('link', { name: '创作文风' }).click()
  const chooser = box('创作提示词')
  await chooser.waitFor()
  await snap('04-style')
  await chooser.click()
  assert.equal(await page.getByRole('option').count(), 9)
  assert.equal(await option('开书立项').getAttribute('aria-selected'), 'true')
  await snap('05-picker')
  await page.keyboard.press('End')
  assert(await option('阶段大事记').evaluate((e) => e === document.activeElement))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await chooser.innerText(), '单章编剧')
  const editor = page.getByLabel('模板内容')
  await editor.fill('一份尚未保存的草稿')
  await chooser.click()
  await option('开书立项').click()
  await chooser.click()
  assert(await option('单章编剧').getByText('未保存').isVisible())
  await page.keyboard.press('Escape')
  assert(await chooser.evaluate((e) => e === document.activeElement))
  assert.equal(await chooser.getAttribute('aria-expanded'), 'false')
  await chooser.click()
  await option('单章编剧').click()
  assert.equal(await editor.inputValue(), '一份尚未保存的草稿')
  await button('返回开书向导').click()
  await page.getByText('创作偏好', { exact: true }).click()
  await page.waitForTimeout(700)
  assert.equal(await button('第一人称').getAttribute('aria-pressed'), 'true')
  assert.equal(await count.inputValue(), '2700')
  assert.equal(await button('冷峻').getAttribute('aria-pressed'), 'true')
  for (const [w, h] of [
    [320, 640],
    [390, 844],
    [1366, 900],
  ]) {
    await size(w, h)
    await page
      .locator('.writingOptions')
      .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await snap('prefs-' + w)
  }
  await button('返回书架').click()
  await size()
  await button('试读《退潮后，请签收》').click()
  await page.locator('.prose').waitFor()
  await button('更多操作').click()
  await button('导出作品').click()
  const branches = box('正文时间线')
  await branches.click()
  await snap('06-lines')
  await page
    .locator('.choiceSheet')
    .evaluate((el) => el.dispatchEvent(new Event('cancel', { cancelable: true })))
  await branches.waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 1)
  await branches.click()
  await option('潮下的盐灯').click()
  assert.equal(await branches.innerText(), '潮下的盐灯')
  await button('关闭').click()
  await button('故事手记').click()
  await button('新增设定').click()
  await box('分类').click()
  await option('伏笔').click()
  await box('状态').click()
  await option('已回收').click()
  assert.equal(await box('状态').innerText(), '已回收')
  await snap('07-entry')
  await button('关闭').click()
  await button('排版').click()
  await button('暗夜').click()
  await button('完成').click()
  await button('故事手记').click()
  await page.getByRole('tab', { name: '记忆变更' }).click()
  await box('筛选变更').click()
  await snap('08-night')
  await option('章节规划').click()
  await button('关闭').click()
  await button('回到书架').click()
  await box('书架排序').click()
  await snap('09-order')
  await option('书名顺序').click()
  await page.getByRole('link', { name: '设置' }).click()
  await page.getByRole('link', { name: '创作文风' }).click()
  for (const [w, h] of [
    [320, 640],
    [390, 844],
    [1366, 900],
  ]) {
    await size(w, h)
    await chooser.click()
    await snap('picker-' + w)
    await option('写后归档').click()
  }
  await check()
  console.log(
    'PASS launch, typography, POV, chapter length, tone, nested menus, draft state, sorting, dark mode and keyboard',
  )
} finally {
  await driver.close()
}
