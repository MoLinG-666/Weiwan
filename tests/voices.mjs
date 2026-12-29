// Use a fresh, disposable server. Only TEST_WIKI=1 performs a public encyclopedia search.
import assert from 'node:assert/strict'
import { api, browser, server } from './driver.mjs'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/llm-profiles'), [])
assert.deepEqual(await api('/books'), [])
const { page, button, shot, driver, check } = await browser()
page.setDefaultTimeout(90000)
const size = (width, height = 844) => page.setViewportSize({ width, height })
const sizes = [
  [390, 844],
  [320, 680],
  [360, 780],
  [1366, 900],
]
const cast = page.getByRole('switch', { name: '群像叙事' })
const menu = (name) => page.getByRole('combobox', { name, exact: true })
const choose = (name) => page.getByRole('option', { name, exact: true }).click()
const snap = async (selector, label) => {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  await page
    .locator(selector)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await page.waitForTimeout(350)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.dialogBody,.dialogInner,.optionsInfo,.povChoices,.castToggle,.writingFields,.toolsSelectors,.modelTools,.field,.searchTry,.sourceList,.researchSources,.sourceAddress,.toolsSelectors .choiceTrigger>span,.choiceList,.writingOptions,.dialogFoot,.modelActions',
      ),
    ]
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
      .map((e) => e.className + ' ' + e.scrollWidth + '/' + e.clientWidth),
  )
  await shot(label)
  assert.deepEqual(overflow, [], label)
  assert.equal(await page.locator('select').count(), 0)
}
try {
  await size(390)
  await page.goto(server)
  await page.locator('a[href="#/new"]').first().click()
  await page.getByLabel('核心灵感').fill('运河上一艘邮船，收到了三封寄给明天的信。')
  await page.locator('.writingOptions summary').click()
  await page.waitForTimeout(800)
  assert.equal(await button('自由叙事').getAttribute('aria-pressed'), 'true')
  await button('一三交替').click()
  await cast.click()
  assert(await cast.isChecked())
  for (const [w, h] of sizes) {
    await size(w, h)
    await snap('.writingOptions', 'narrative-' + w)
  }
  await size(390)
  await page.locator('.povChoices button').filter({ hasText: '自己定' }).click()
  const text = '日记用第一人称，信里用“你”，抵达码头后切到船长的第三人称。'
  const rules = page.getByLabel('叙事规则')
  await rules.fill(text)
  await button('第二人称').click()
  await page.locator('.povChoices button').filter({ hasText: '自己定' }).click()
  assert.equal(await rules.inputValue(), text)
  await snap('.writingOptions', 'custom')
  await page.reload()
  await page.locator('.writingOptions summary').click()
  assert(await cast.isChecked())
  assert.equal(await rules.inputValue(), text)
  await button('返回书架').click()
  await button('试读《退潮后，请签收》').click()
  await page.locator('.prose').waitFor()
  await button('更多操作').click()
  await button('作品设置').click()
  assert.equal(
    await page.locator('.povChoices button').filter({ hasText: '第三人称' }).getAttribute('aria-pressed'),
    'true',
  )
  await button('第二人称').click()
  await cast.click()
  await snap('.storyBasics', 'book')
  await button('保存设置').click()
  await page.locator('.bookSetup').waitFor({ state: 'detached' })
  assert.equal((await api('/books'))[0].pov_mode, '群像叙事 · 第二人称')
  await button('回到书架').click()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await button('添加模型').click()
  await button('Ollama').click()
  await page.getByLabel('模型 ID').fill('fixture')
  assert.equal(await menu('联网查资料').innerText(), '关闭')
  await menu('模型思考').click()
  await shot('effort')
  await choose('深入')
  await page.locator('.protocolSettings summary').click()
  await menu('思考协议').click()
  await choose('通义千问')
  assert.equal(await menu('模型思考').innerText(), '开启思考')
  await menu('思考协议').click()
  await choose('自动识别')
  await page.locator('.protocolSettings summary').click()
  await menu('联网查资料').click()
  assert.equal(await page.getByRole('option', { name: 'DeepSeek 搜索' }).count(), 1)
  assert.equal(await page.getByRole('option').count(), 13)
  await page.waitForTimeout(360)
  await page.mouse.move(0, 0)
  await shot('search-all')
  await button('搜网页').click()
  assert.equal(await page.getByRole('option').count(), 8)
  await shot('search-web')
  await button('免密钥').click()
  assert.equal(await page.getByRole('option').count(), 5)
  await shot('search-free')
  await button('查文献').click()
  assert.equal(await page.getByRole('option').count(), 2)
  await button('全部 12').click()
  await choose('Tavily 搜索')
  await page.getByLabel('Tavily 搜索密钥').waitFor()
  await snap('.modelTools', 'tavily')
  await button('DeepSeek').click()
  await menu('联网查资料').click()
  await shot('engines')
  await choose('DeepSeek 搜索')
  await button('Ollama').click()
  assert.equal(await menu('联网查资料').innerText(), 'DeepSeek 搜索')
  await page.getByLabel('DeepSeek 搜索密钥').waitFor()
  for (const [w, h] of sizes) {
    await size(w, h)
    await menu('联网查资料').click()
    await snap('.choicePage', 'search-options-' + w)
    await button('关闭选项').click()
  }
  await size(390)
  await menu('联网查资料').click()
  await choose('搜狗搜索')
  await page.getByLabel('智谱搜索密钥').fill('local-ui-test')
  await menu('联网查资料').click()
  await choose('博查搜索')
  assert.equal(await page.getByLabel('博查搜索密钥').inputValue(), '')
  await menu('联网查资料').click()
  await choose('夸克搜索')
  assert.equal(await page.getByLabel('智谱搜索密钥').inputValue(), 'local-ui-test')
  await page.getByLabel('智谱搜索密钥').fill('')
  await menu('联网查资料').click()
  await choose('中文维基百科')
  for (const [w, h] of sizes) {
    await size(w, h)
    await snap('.modelTools', 'tools-' + w)
  }
  await size(390)
  if (process.env.TEST_WIKI === '1') {
    await button('试查资料').click()
    await page.locator('.sourceList article').first().waitFor()
    await snap('.sourceList', 'wiki')
    assert.match(await page.locator('.sourceList').textContent(), /京杭大运河/)
    assert.equal(await page.locator('.sourceList a').count(), 0)
  }
  await button('保存并绑定').click()
  await page.locator('.profile .modelSummary').waitFor()
  const [profile] = await api('/llm-profiles')
  assert.equal(profile.web_search, 'wiki')
  assert.equal(profile.reasoning_effort, 'high')
  await button('编辑模型').click()
  assert.equal(await menu('联网查资料').innerText(), '中文维基百科')
  assert.equal(await menu('模型思考').innerText(), '深入')
  await menu('联网查资料').click()
  await choose('搜狗搜索')
  await page.getByLabel('智谱搜索密钥').fill('local-ui-test')
  await button('保存并绑定').click()
  await page.locator('#model').waitFor({ state: 'detached' })
  await button('编辑模型').click()
  assert.equal(await page.getByLabel('智谱搜索密钥').inputValue(), '')
  await page.locator('.storedSearch summary').click()
  await page.getByLabel('清除 智谱 搜索密钥').check()
  assert.equal(await menu('联网查资料').innerText(), '关闭')
  await button('保存并绑定').click()
  await page.locator('#model').waitFor({ state: 'detached' })
  assert.deepEqual((await api('/llm-profiles'))[0].saved_search_keys, [])
  await check()
  console.log(
    'PASS free voice, independent ensemble, custom draft, old book, protocols, search, storage and responsive layout',
  )
} catch (e) {
  await shot('failure')
  throw e
} finally {
  await driver.close()
}
