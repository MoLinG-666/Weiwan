// Disposable library. Hold the planner request in the browser so no model is contacted.
import { browser, server, api } from './driver.mjs'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, driver, button, shot, check } = await browser()
page.setDefaultTimeout(120000)
const size = (width = 320, height = 716) => page.setViewportSize({ width, height })
const layout = () =>
  page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
const sizes = [
  [320, 716],
  [360, 806],
  [390, 844],
  [1366, 900],
  [320, 640],
  [768, 800],
]
const idea = '主角脑洞清奇，总能想到很多别人无法想象的奇点子，但往往经历各种实验后总能成功'
let resume
const paused = new Promise((r) => {
  resume = r
})
const inspectKeys = async () => {
  const rows = await page.locator('.keyControl').evaluateAll((controls) =>
    controls.map((control) => {
      const box = (el) => el.getBoundingClientRect()
      const field = control.querySelector('input')
      const input = box(field),
        button = box(control.querySelector('button')),
        eye = box(control.querySelector('svg'))
      return {
        center: Math.abs((input.top + input.bottom - eye.top - eye.bottom) / 2),
        hit: Math.min(button.width, button.height),
        inside: input.right >= button.right && input.left < button.left,
        padding: parseFloat(getComputedStyle(field).paddingRight) + button.left - input.right,
      }
    }),
  )
  assert.equal(rows.length, 2)
  for (const r of rows) assert(r.center < 0.6 && r.hit >= 44 && r.inside && r.padding >= 1, JSON.stringify(r))
}
try {
  await size()
  await page.route('**/api/llm-profiles', (r) =>
    r.fulfill({
      json: [
        {
          id: 1,
          name: '本地样例',
          model_name: 'MiniMax-M4',
          defaults: ['planner'],
          web_search: 'wiki',
          base_url: 'http://127.0.0.1:11434/v1',
        },
      ],
    }),
  )
  await page.route('**/api/books/genesis', async (r) => {
    await paused
    await r.abort().catch(() => {})
  })
  await page.goto(server + '/#/new')
  await page.getByLabel('核心灵感').fill(idea)
  await button('生成开书方案').click()
  const illustration = page.locator('.planArt img')
  await illustration.evaluate((i) => i.decode())
  for (const [width, height] of sizes) {
    await size(width, height)
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
    await layout()
    const bottom = await button('停止构思').boundingBox()
    console.log('Plan', width, height, 'stop at', bottom.y + bottom.height)
    await shot('plan-' + width + '-' + height)
    assert(bottom.y + bottom.height <= height + 1)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() =>
    document.querySelector('.planArt img')?.currentSrc.endsWith('/inkling.webp'),
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(() =>
    document.querySelector('.planArt img')?.currentSrc.endsWith('/writing.webp'),
  )
  await button('停止构思').click()
  assert.equal(await page.getByLabel('核心灵感').inputValue(), idea)
  resume()
  console.log('PASS animation, reduced motion and draft on stop')
  await page.unroute('**/api/llm-profiles')
  await page.goto(server + '/#/settings')
  await page.reload()
  await button('添加模型').click()
  const search = page.getByRole('combobox', { name: '联网查资料' })
  await search.click()
  await page.getByRole('option', { name: 'Tavily 搜索' }).click()
  await page.getByLabel('试查关键词').fill('')
  for (const [width, height] of sizes) {
    await size(width, height)
    await page
      .locator('.searchCheck')
      .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await layout()
    await inspectKeys()
    await shot('search-' + width + '-' + height)
  }
  await size()
  await page
    .locator('.credential small')
    .last()
    .evaluate((el) => (el.textContent = '与模型密钥分开，仅在这项服务中使用'))
  await layout()
  await inspectKeys()
  const key = page.getByLabel('Tavily 搜索密钥', { exact: true })
  await key.fill('fixture-value')
  await button('显示搜索密钥').click()
  assert.equal(await key.getAttribute('type'), 'text')
  await inspectKeys()
  await search.click()
  await page.getByRole('option', { name: '智谱搜索' }).click()
  assert.equal(await page.getByLabel('智谱搜索密钥', { exact: true }).getAttribute('type'), 'password')
  await inspectKeys()
  await button('显示密钥').click()
  const modelKey = page.getByLabel('API Key', { exact: true })
  assert.equal(await modelKey.getAttribute('type'), 'text')
  await button('隐藏密钥').click()
  assert.equal(await modelKey.getAttribute('type'), 'password')
  await modelKey.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await layout()
  await shot('key-mobile')
  console.log('PASS both controls centered across widths, wrapped label, reveal, hide and service change')
  await check()
} catch (error) {
  await shot('failure')
  throw error
} finally {
  resume()
  await driver.close()
}
