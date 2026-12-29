// Run only against a disposable empty library. All content comes from the included samples.
import { browser, api, server } from './driver.mjs'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, button, driver, check, shot } = await browser()
page.setDefaultTimeout(90000)
const size = Number(process.env.TOUR_WIDTH || 390)
const height = Number(process.env.TOUR_HEIGHT || 844)
const snap = async (name) => {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(180)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.dialogBody,.dialogInner,.tabs,.dialogFoot,.reader,.settingsContent,.paper,.bookCard,.readNav,.chapterNav,.dialogHead,.modelActions,.timeline',
      ),
    ]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className + ' ' + el.scrollWidth + '/' + el.clientWidth),
  )
  assert.deepEqual(overflow, [], name + ' overflow ' + overflow.join(', '))
  await shot(name)
}
const open = async (name, selector, image) => {
  await button(name).first().click()
  await page.locator(selector).first().waitFor()
  await snap(image)
}
const close = () => button('关闭').click()
try {
  await page.setViewportSize({ width: size, height })
  await page.goto(server)
  await button('试读《退潮后，请签收》').waitFor()
  await snap('01-open')
  await open('试读《退潮后，请签收》', '.prose', '02-reader')
  await open('目录', '.tocItem', '03-catalog')
  await open('查正文', '.passages', '04-find')
  await page.getByLabel('正文关键词').fill('邮局')
  await page.locator('.passage').first().waitFor()
  await snap('05-result')
  await close()
  await open('平行时间线', '.timeline', '06-line')
  await close()
  await open('故事手记', '.cardPanel', '07-notes')
  await page.locator('.cardPanel summary').first().click()
  await snap('08-character')
  await page.getByRole('tab', { name: '暗线大纲' }).click()
  await snap('09-spoiler')
  await page.getByRole('tab', { name: '记忆变更' }).click()
  await snap('10-memory')
  await page.getByRole('tab', { name: '透视镜' }).click()
  await snap('11-lens')
  await close()
  await open('排版', '.swatch', '12-typeset')
  await close()
  await open('更多操作', '.actionList', '13-more')
  await open('作品设置', '.dialogFoot', '14-prefs')
  await close()
  await button('更多操作').click()
  await open('导出作品', '.transferList', '15-export')
  await close()
  await open('我的书摘', '.noHits', '16-clips')
  await close()
  const [book] = await api('/books?view=shelf')
  const w = await api('/books/' + book.id)
  const chapter = await api('/chapters/' + w.chapters[0].id)
  for (const start of [0, chapter.content.indexOf('南线')]) {
    const end = chapter.content.indexOf('\n', start)
    assert(start >= 0 && end > start)
    await api('/chapters/' + chapter.id + '/clippings', 'POST', {
      start,
      end,
      excerpt: chapter.content.slice(start, end),
      branch_id: w.book.active_branch_id,
      revision: chapter.revision,
    })
  }
  await open('我的书摘', '.clipping', '17-quotes')
  await button('原文顺序').click()
  await page.waitForFunction(() =>
    document.querySelector('.clipping blockquote')?.textContent.startsWith('退潮后'),
  )
  await page.getByText('共 2 条', { exact: true }).waitFor()
  await close()
  await button('我的书摘').click()
  await page.locator('.clipping').first().waitFor()
  assert.equal(await button('原文顺序').getAttribute('aria-pressed'), 'true')
  await close()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.chapterNum').textContent.includes('2'))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.chapterNum').textContent.includes('3'))
  await page.waitForTimeout(450)
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(300)
  await snap('18-director')
  await button('排版').click()
  await button('暗夜').click()
  await button('完成').click()
  await page.waitForTimeout(350)
  await page.evaluate(() => scrollTo(0, 0))
  await snap('19-night')
  await open('目录', '.tocItem', '20-moon')
  await close()
  await button('排版').click()
  await button('暖纸').click()
  await button('完成').click()
  await page.waitForTimeout(450)
  await page.evaluate(() =>
    scrollTo(
      0,
      (document.querySelector('.prose').getBoundingClientRect().bottom + scrollY - innerHeight + 32) * 0.38,
    ),
  )
  await page.waitForTimeout(750)
  const other = await (await fetch(server + '/samples/Tomorrow.json')).json()
  await api('/books/import?sample=Tomorrow', 'POST', other)
  await open('回到书架', '.bookCard', '21-home')
  await page.getByRole('button', { name: /有书摘/ }).click()
  assert.equal(await page.locator('.bookCard').count(), 1)
  await page.getByRole('button', { name: /有分支/ }).click()
  assert.equal(await page.locator('.bookCard').count(), 1)
  await page.getByRole('button', { name: /^全部/ }).click()
  assert.equal(await page.locator('.bookCard').count(), 2)
  await button('列表视图').click()
  await snap('22-list')
  await open('管理《退潮后，请签收》', '.actionList', '23-menu')
  await close()
  await page.locator('a[href="#/settings"]').click()
  await button('添加模型').waitFor()
  await snap('24-models')
  assert(
    await page
      .locator('.emptyRole .woodcut')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundImage.includes('margins.svg')),
  )
  await open('添加模型', '#model', '25-dialog')
  await button('取消').click()
  await page.getByText('创作文风', { exact: true }).click()
  await page.getByLabel('模板内容').waitFor()
  await snap('26-style')
  const template = page.getByLabel('模板内容')
  const chooser = page.getByRole('combobox', { name: '创作提示词' })
  const baseline = await template.inputValue()
  await template.fill('暂存的文风')
  await chooser.click()
  await page.getByRole('option', { name: '单章编剧' }).click()
  await chooser.click()
  await page.getByRole('option', { name: '开书立项' }).click()
  assert.equal(await template.inputValue(), '暂存的文风')
  await page.getByLabel(/额外禁用套话/).fill('像是、像是、仿佛')
  await page.getByText('数据管理', { exact: true }).click()
  await page.locator('.backupSummary').waitFor()
  await snap('27-data')
  await page.getByText('创作文风', { exact: true }).click()
  await template.waitFor()
  assert.equal(await template.inputValue(), '暂存的文风')
  assert.equal(await page.getByLabel(/额外禁用套话/).inputValue(), '像是、像是、仿佛')
  assert.equal((await api('/prompt-templates'))[0].content, baseline)
  await button('返回书架').click()
  await button('查看《退潮后，请签收》的分支').click()
  await page.locator('.timeline.active').waitFor()
  assert.equal(await page.locator('.timeline').count(), 4)
  await close()
  await check()
  console.log('PASS', size, height, '27 views')
} finally {
  await driver.close()
}
