// Only use a fresh local instance. The planner below is a response fixture in
// the test browser. No prompts leave this process.
import { browser, server, api } from './driver.mjs'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, driver, button, check, shot, errors } = await browser()
const input = page.getByLabel('核心灵感', { exact: true })
const heading = page.getByRole('heading', { name: '新书草稿' })
const widths = [
  [320, 640],
  [320, 688],
  [360, 720],
  [375, 812],
  [390, 844],
  [414, 896],
  [540, 915],
  [680, 960],
  [768, 768],
  [768, 1024],
  [821, 880],
  [1024, 768],
  [1440, 900],
]
page.setDefaultTimeout(90000)
try {
  await page.goto(server + '/#/new')
  await heading.waitFor()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    const metrics = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect()
      return {
        width: document.documentElement.scrollWidth,
        bottom: box('.ideaForm .primary').bottom,
        illustrationGap: box('.draftTitle img').left - box('h1').right,
        genres: Array.from(document.querySelectorAll('.genrePlates button'), (el) => [
          el.scrollWidth - el.clientWidth,
          el.clientHeight,
        ]),
      }
    })
    assert(metrics.width <= width, JSON.stringify([width, metrics]))
    assert(metrics.bottom <= height, JSON.stringify([width, metrics]))
    assert(metrics.illustrationGap >= 0, JSON.stringify([width, metrics]))
    assert.equal(metrics.genres.length, 8)
    for (const [overlap, tap] of metrics.genres)
      assert(overlap <= 1 && tap >= 44, JSON.stringify([width, metrics]))
    if ([320, 390, 1440].includes(width)) await shot('new-' + width)
  }
  console.log('PASS 桌面与小屏首屏可见、插图间距与题材点击区域')
  await page.setViewportSize({ width: 320, height: 688 })
  await button('前往设置').click()
  await button('返回开书向导').click()
  await heading.waitFor()
  assert.equal(await input.inputValue(), '')
  const copies = new Set()
  for (const title of ['悬疑', '东方奇幻', '科幻', '武侠', '都市', '历史', '言情', '不限']) {
    await button(title).click()
    assert.equal(await button(title).getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('.genrePlates [aria-pressed=true]').count(), 1)
    const example = await input.getAttribute('placeholder')
    copies.add(example)
    await button('用这句').click()
    assert.equal(await input.inputValue(), example)
    await button('换个灵感').click()
    const first = await input.inputValue()
    assert(first && first !== example)
    await button('换个灵感').click()
    assert.notEqual(first, await input.inputValue())
    await button('撤销').click()
    assert.equal(await input.inputValue(), '')
  }
  assert.equal(copies.size, 8)
  const original = '初春，雪线之下的最后一列客车。'
  await input.fill(original)
  await button('悬疑').click()
  assert.equal(await input.inputValue(), original)
  await button('换个灵感').click()
  await button('换个灵感').click()
  await button('前往设置').click()
  await button('返回开书向导').click()
  await button('还原我的灵感').click()
  assert.equal(await input.inputValue(), original)
  await button('自定义').click()
  const custom = page.getByLabel('题材', { exact: true })
  assert(await custom.evaluate((el) => el === document.activeElement))
  assert.equal(await custom.inputValue(), '悬疑')
  await custom.fill('蒸汽时代的海洋冒险'.repeat(8))
  assert.equal(await page.locator('.genrePlates [aria-pressed=true]').count(), 0)
  await button('第一人称').click()
  await page.getByLabel('单章目标字数').fill('2300')
  await page.getByText('创作偏好', { exact: true }).click()
  await page.getByText(/第一人称.*2,300/).waitFor()
  await shot('new-custom')
  await button('前往设置').click()
  await button('返回开书向导').click()
  await page.getByText(/第一人称.*2,300/).waitFor()
  assert.equal(await input.inputValue(), original)
  const small = (await input.boundingBox()).height
  await input.fill('长篇测试\n'.repeat(1000))
  const tall = (await input.boundingBox()).height
  assert(tall > small && tall <= small * 3 + 1)
  await input.fill(original)
  assert.equal((await input.boundingBox()).height, small)
  console.log('PASS 八个选项、示例、连换和还原、自定义与 5000 字草稿')
  let calls = 0
  await page.route('**/api/llm-profiles', (route) =>
    route.fulfill({ json: [{ defaults: ['planner'], model_name: '本地测试' }] }),
  )
  await page.route('**/api/books/genesis', async (route) => {
    const data = route.request().postDataJSON()
    assert.equal(data.user_premise, original)
    assert.equal(data.genre, '悬疑')
    assert.equal(data.target_chapter_words, 2300)
    assert.equal(data.pov_mode, '第一人称')
    calls++
    await route.fulfill({ status: 422, json: { error: '本机测试已拦截' } })
  })
  await page.reload()
  await button('生成开书方案').waitFor()
  await button('悬疑').click()
  assert.equal(await input.inputValue(), original)
  await input.fill('')
  await button('生成开书方案').click()
  assert.equal(calls, 0)
  await input.fill(original)
  assert.deepEqual(errors, [])
  await input.press('Control+Enter')
  await page.getByText('本机测试已拦截').waitFor()
  // Chromium may log the one deliberately failed request.
  if (errors.length === 1 && /^Failed to load resource: .*status of 422/.test(errors[0])) errors.pop()
  assert.equal(calls, 1)
  assert.equal(await input.inputValue(), original)
  console.log('PASS 设置往返、模型已绑定时的必填校验、快捷键、参数和失败后恢复')
  await check()
} finally {
  await driver.close()
}
