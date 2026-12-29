// Run only against an empty, isolated local server. Uses the two bundled books
// and a disposable local protocol endpoint. No external model or key is used.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { browser, api, server } from './driver.mjs'

assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { driver, page, button, check, shot } = await browser()
const urls = []
page.on('request', (req) => urls.push(new URL(req.url()).pathname))
const secret = randomUUID()
let calls = 0
const fixture = createServer(async (req, res) => {
  let text = ''
  for await (const chunk of req) text += chunk
  calls++
  if (
    req.url !== '/v1/chat/completions' ||
    req.headers.authorization !== 'Bearer ' + secret ||
    JSON.parse(text).model !== 'loopback-test'
  ) {
    res.writeHead(400).end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ choices: [{ message: { content: '连接成功' }, finish_reason: 'stop' }] }))
})
fixture.listen(0, '127.0.0.1')
await once(fixture, 'listening')
const modelURL = 'http://127.0.0.1:' + fixture.address().port + '/v1'
const reading = (n) =>
  page.waitForFunction(
    (num) =>
      document
        .querySelector('.chapterNum')
        ?.textContent.trim()
        .startsWith('第 ' + num + ' 章'),
    n,
  )
try {
  await page.goto(server)
  await button('试读《退潮后，请签收》').waitFor()
  await page.waitForLoadState('networkidle')
  assert(!urls.some((path) => path.startsWith('/samples/')))
  await page.setViewportSize({ width: 320, height: 660 })
  const seed = '雨下了一夜，城市长出了翅膀。'
  const input = page.getByLabel('一句话灵感')
  await input.fill(seed)
  await button('换个灵感').click()
  await button('换个灵感').click()
  await shot('small-idea')
  await button('恢复我的灵感').click()
  assert.equal(await input.inputValue(), seed)
  await page.evaluate(() => {
    localStorage.setItem(
      'weiwan.reading',
      JSON.stringify({ theme: 'green', font: 'serif', height: 2, size: 21, width: 720 }),
    )
  })
  await button('试读《退潮后，请签收》').click()
  await reading(1)
  assert.equal(await page.locator('.reader.theme-mist').count(), 1)
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('weiwan.reading'))), {
    theme: 'mist',
    font: 'serif',
    height: 2,
    size: 21,
    width: 720,
  })
  assert.equal(urls.filter((path) => path.startsWith('/samples/')).length, 1)
  const [book] = await api('/books')
  const path = '/books/' + book.id
  const w = await api(path)
  assert.equal(w.branches.length, 4)
  const planned = w.chapters.find((c) => c.status === 'planned')
  assert(planned && w.book.spoiler_shield_enabled)
  await page.keyboard.press('f')
  await button('退出沉浸阅读').waitFor()
  assert.equal(await page.locator('.readNav').isVisible(), false)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowRight')
  await reading(2)
  await page.keyboard.press('c')
  const search = page.getByLabel('搜索目录')
  await search.fill(planned.title)
  await page.getByText('没有符合条件的章节').waitFor()
  await search.fill('第 ' + planned.chapter_index + ' 章')
  assert.equal(await page.locator('.tocItem').count(), 1)
  assert(!(await page.locator('.tocItem').first().innerText()).includes(planned.title))
  assert(await page.locator('.tocItem').first().isDisabled())
  await button('定位本章').click()
  await button('分支').click()
  assert((await page.locator('.tocItem').count()) > 0)
  await button('全部').click()
  await button('按章号降序').click()
  assert(
    (await page.locator('.tocItem').first().innerText()).includes(
      '第 ' + w.chapters.at(-1).chapter_index + ' 章',
    ),
  )
  await search.fill('3')
  await search.press('Enter')
  await reading(3)
  await page.waitForTimeout(250)
  await page.getByLabel('导演干预').fill('保留雨天见面的约定。')
  await page.getByRole('combobox', { name: '干预范围' }).click()
  await page.getByRole('option', { name: '长期主线', exact: true }).click()
  await page.locator('.options button').first().click()
  await page.getByRole('dialog', { name: '连接创作模型' }).waitFor()
  assert(!urls.includes('/api' + path + '/chapters/next/stream'))
  await shot('connect')
  await button('继续阅读').click()
  await button('连接模型').click()
  await button('返回阅读').waitFor()
  await button('添加模型').click()
  await button('Ollama').click()
  await page.getByLabel('模型 ID').fill('loopback-test')
  const url = page.getByLabel('接口地址 · Base URL')
  const key = page.getByLabel('API Key')
  await key.fill(secret)
  await url.fill(modelURL)
  assert.equal(await key.inputValue(), '')
  await key.fill(secret)
  await button('测试连接').click()
  await page.getByText(/连接成功.*尚未保存/).waitFor()
  assert.equal(calls, 1)
  assert.deepEqual(await api('/llm-profiles'), [])
  await button('保存并绑定').click()
  await button('编辑模型').click()
  await key.fill('replacement')
  await key.fill('')
  assert.equal(await page.getByLabel('清除原密钥').isChecked(), false)
  await button('测试连接').click()
  await page.getByText(/连接成功.*尚未保存/).waitFor()
  assert.equal(calls, 2)
  await button('取消').click()
  const [profile] = await api('/llm-profiles')
  const changed = await fetch(server + '/api/llm-profiles/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: { ...profile, base_url: modelURL + '/other' }, profile_id: profile.id }),
  })
  assert.equal(changed.status, 400)
  assert.equal(calls, 2)
  assert(!JSON.stringify(await api('/backup')).includes(secret))
  await button('返回阅读').click()
  await reading(3)
  assert.equal(await page.getByLabel('导演干预').inputValue(), '保留雨天见面的约定。')
  assert.equal(await page.getByRole('combobox', { name: '干预范围' }).evaluate((el) => el.value), 'global')
  await page.keyboard.press('ArrowLeft')
  await reading(2)
  for (const width of [320, 390, 768, 801, 860, 960, 1001, 1280]) {
    await page.setViewportSize({ width, height: 850 })
    await page.waitForTimeout(80)
    const ok = await page.evaluate(() => {
      const tools = document.querySelector('.readNav').getBoundingClientRect()
      const actions = document.querySelector('.readerActions').getBoundingClientRect()
      const head = document.querySelector('.readHead').getBoundingClientRect()
      return (
        document.documentElement.scrollWidth <= innerWidth + 1 &&
        (tools.top >= head.bottom || tools.left >= actions.right - 1)
      )
    })
    assert(ok, 'tools overlap at ' + width)
  }
  console.log('PASS 离线试读、旧排版迁移、沉浸、目录、缺少角色提示、测试后保存、返回阅读及 8 种宽度')
  await page.evaluate(() => {
    const native = window.fetch
    window.drop = true
    window.fetch = async (u, o) => {
      if (window.drop && String(u).endsWith('/progress')) throw Error('simulated disconnect')
      return native(u, o)
    }
    scrollTo(
      0,
      (document.querySelector('.prose').getBoundingClientRect().bottom + scrollY - innerHeight + 32) * 0.45,
    )
  })
  await page.waitForFunction(
    () => Math.abs(+document.querySelector('.readLine i').style.width.replace('%', '') - 45) < 0.5,
  )
  await page.waitForFunction(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('weiwan.pending.'))
      .some((k) => Math.abs(JSON.parse(localStorage.getItem(k)).pct - 0.45) < 0.005),
  )
  await page.evaluate(() => {
    window.drop = false
    window.dispatchEvent(new Event('online'))
  })
  await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('weiwan.pending.')))
  assert(Math.abs((await api(path)).book.progress_pct - 0.45) < 0.005)
  await page.keyboard.press('t')
  await page.getByRole('slider', { name: '字号' }).press('ArrowRight')
  await button('完成').click()
  await page.waitForTimeout(400)
  const mark = async () => Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'))
  assert(Math.abs((await mark()) - 45) <= 1)
  await page.evaluate(() => {
    const actual = window.fetch
    window.fetch = async (u, o) => {
      if (String(u).endsWith('/progress')) await new Promise((done) => setTimeout(done, 650))
      return actual(u, o)
    }
    scrollTo(
      0,
      (document.querySelector('.prose').getBoundingClientRect().bottom + scrollY - innerHeight + 32) * 0.68,
    )
  })
  await page.waitForFunction(() => document.querySelector('.readLine').getAttribute('aria-valuenow') === '68')
  await button('回到书架').click()
  await page.getByText(/本章 68%/).waitFor()
  await button('精选试读').click()
  await button('试读《明天的底片》').click()
  await reading(1)
  await button('回到书架').click()
  await button('搜索').waitFor()
  await page.keyboard.press('/')
  const shelf = page.getByLabel('搜索书架')
  await shelf.fill('底片')
  assert.equal(await page.locator('.bookCard').count(), 1)
  await shelf.fill('没有这本书')
  await button('清除搜索').click()
  await page.getByRole('combobox', { name: '书架排序' }).click()
  await page.getByRole('option', { name: '字数最多', exact: true }).click()
  assert.match(await page.locator('.bookCard h3').first().innerText(), /明天的底片/)
  await button('精选试读').click()
  await button('阅读《退潮后，请签收》').click()
  await reading(2)
  assert.equal((await api('/books')).length, 2)
  assert.equal(await mark(), 68)
  assert.equal(calls, 2)
  await api('/llm-profiles/' + profile.id, 'DELETE')
  console.log('PASS 阅读进度离线暂存、恢复重试、字号调整、延迟保存、书架搜索排序、试读去重和续读')
  await check()
} finally {
  await driver.close()
  fixture.close()
  fixture.closeAllConnections()
}
