// Inspect the fonts actually used for a run of mixed Chinese text, including
// form controls. Run against a disposable server only.
import assert from 'node:assert/strict'
import { browser, server, api } from './driver.mjs'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, driver, shot, button, check } = await browser()
const mobile = { width: 390, height: 844 }
const desktop = { width: 1366, height: 920 }
const sample = '霜落橘巷，岚起鲸归。雲霧繚繞 ABC 123'
const baseline = process.env.BASELINE === '1'
page.setDefaultTimeout(100000)
const cdp = await page.context().newCDPSession(page)
await cdp.send('DOM.enable')
await cdp.send('CSS.enable')
async function inspect(locator, name, value = sample) {
  await locator.waitFor()
  const editable = await locator.evaluate((e) => e.matches('textarea,input'))
  if (editable) await locator.fill(value)
  await locator.evaluate(async (e, text) => {
    e.setAttribute('data-font-probe', '')
    const s = getComputedStyle(e)
    // Chromium may hide runs inside a user-agent shadow tree. A mirror using
    // the exact computed styles also covers headings and clipped inputs.
    const mirror = document.createElement('span')
    mirror.id = 'font-mirror'
    mirror.textContent = text
    Object.assign(mirror.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      opacity: 0,
      pointerEvents: 'none',
      fontFamily: s.fontFamily,
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      whiteSpace: 'nowrap',
    })
    document.body.append(mirror)
    void mirror.offsetWidth
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, value)
  const { root } = await cdp.send('DOM.getDocument')
  for (const selector of ['[data-font-probe]', '#font-mirror']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    console.log(name, selector, fonts.map((f) => f.postScriptName + '=' + f.glyphCount).join(','))
    if (!baseline) {
      if (selector === '#font-mirror') assert(fonts.length > 0)
      const family = new Set(fonts.map((f) => f.postScriptName.replace('Extended', '')))
      assert(
        family.size <= 1 && fonts.every((f) => f.isCustomFont && /^Weiwan(Hei|Song)/.test(f.postScriptName)),
        name,
      )
    }
  }
  await locator.evaluate((e) => {
    e.removeAttribute('data-font-probe')
    document.querySelector('#font-mirror').remove()
  })
}
try {
  await page.setViewportSize(mobile)
  await page.goto(server, { timeout: 90000 })
  await page.locator('a[href="#/new"]').first().click()
  await inspect(
    page.getByLabel('核心灵感'),
    'premise',
    '我随便打几个字，为什么一半大一半小？\n霜落橘巷，岚起鲸归。繁體中文 ABC 123\n鬓、骤、榴、璃、雾、剑、侠、龙、凤、龟。',
  )
  await inspect(page.locator('.quickGenres h2'), 'heading')
  await inspect(page.locator('.leafFoot button,.leafFoot span').first(), 'helper')
  await shot('mobile-premise')
  await page.locator('.writingOptions summary').click()
  await inspect(page.getByPlaceholder('例如东方奇幻'), 'genre', '霜落橘巷，岚起鲸归')
  await inspect(page.getByPlaceholder(/用短句/), 'style')
  await page
    .locator('.writingFields')
    .first()
    .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await shot('mixed-style')
  await page.setViewportSize(desktop)
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
  await shot('desktop-premise')
  await button('返回书架').click()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await button('添加模型').click()
  await inspect(page.getByLabel('配置名称'), 'name')
  await inspect(page.getByLabel('模型 ID'), 'model', '鲸落橘巷-Writer-V1.8')
  await inspect(page.locator('#model input[type="url"]'), 'address', 'https://example.org/v1')
  await shot('desktop-input')
  await page.setViewportSize(mobile)
  await shot('mobile-input')
  await page.getByRole('combobox', { name: '联网查资料' }).click()
  await page.getByRole('option', { name: '中文维基百科' }).click()
  await inspect(page.getByLabel('试查关键词'), 'query', '繁體風霜與古書')
  await button('取消').click()
  await page.goto(server + '/#/')
  await button('试读《退潮后，请签收》').click()
  await inspect(page.locator('.prose').first(), 'prose')
  await button('排版').click()
  await button('黑体 · 无衬线').click()
  await button('完成').click()
  await inspect(page.locator('.prose.sans'), 'prose-sans')
  await button('目录').first().click()
  await button('查正文').click()
  await inspect(page.getByLabel('正文关键词'), 'find', '麒麟與鳳凰')
  await button('关闭').click()
  await button('更多操作').click()
  await button('作品设置').click()
  await inspect(page.getByLabel('书名', { exact: true }), 'title', '霜落橘巷，岚起鲸归')
  await inspect(
    page.locator('.bookSetup > .field textarea').first(),
    'synopsis',
    '舊夢猶在，雲霧繚繞。鲸、霜、橘、岚、雾、龟。',
  )
  await shot('title')
  await button('取消').click()
  await page.locator('.prose').evaluate((e) => {
    const t = [...e.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.length > 8)
    const r = new Range()
    r.setStart(t, 1)
    r.setEnd(t, 8)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
  })
  await button('改写').click()
  await inspect(page.getByPlaceholder('希望这段文字如何改变？'), 'rewrite', '窗邊飄著霧，巷尾的橘貓剛睡著。')
  await shot('rewrite')
  await button('取消').click()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.chapterNum').textContent.includes('2'))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.chapterNum').textContent.includes('3'))
  await inspect(page.getByPlaceholder(/先别揭开谜底/), 'director', '雨過天晴，書鋪旁多了一封沒有郵戳的信。')
  await shot('director')
  await check()
  console.log('PASS mixed-script form fields and reading faces')
} catch (e) {
  await shot('failure')
  throw e
} finally {
  await driver.close()
}
