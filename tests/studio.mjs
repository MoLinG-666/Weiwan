// Run against a clean disposable store with ffmpeg available. No paid services.
import { browser, server, api } from './driver.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual((await api('/studio')).ready, [])
const sample = JSON.parse(readFileSync('apps/web/public/samples/Tomorrow.json', 'utf8'))
const {
  imported: [book],
} = await api('/books/import', 'POST', sample)
const silent = execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  '-f',
  'lavfi',
  '-i',
  'anullsrc=channel_layout=mono:sample_rate=32000',
  '-t',
  '24',
  '-b:a',
  '48k',
  '-f',
  'mp3',
  'pipe:1',
]).toString('base64')
const fixture = readFileSync('apps/web/public/jacket-beacon.webp')
const { page, driver, button, check, shot } = await browser()
page.setDefaultTimeout(90000)
let spoken = 0,
  painted = 0
const snap = async (name) => {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(250)
  await shot(name)
  assert.deepEqual(
    await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'dialog[open] .dialogBody,.jacket,.listening,.studioSetup,.chapterHeading,.readHead',
        ),
      )
        .filter((e) => e.scrollWidth > e.clientWidth + 2)
        .map((e) => e.className),
    ),
    [],
  )
}
try {
  await page.addInitScript(() => {
    const AudioElement = window.Audio
    window.Audio = function (url) {
      const player = new AudioElement(url)
      window.lastPlayer = player
      return player
    }
  })
  await page.route('**/api/studio/speak', async (route) => {
    const { text } = route.request().postDataJSON()
    assert(text.length > 0 && text.length < 500)
    spoken++
    await route.fulfill({ json: { mp3: silent } })
  })
  await page.route('**/api/studio/illustrate', async (route) => {
    painted++
    assert.equal(route.request().postDataJSON().bookId, book.id)
    if (process.env.WEIWAN_FIXTURE_PAINTER === '1') return route.continue()
    await route.fulfill({ json: { src: 'data:image/webp;base64,' + fixture.toString('base64') } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(server + '/#/settings')
  await page.locator('.studioEntry').click()
  await page.getByLabel('MiniMax API Key').waitFor()
  await snap('studio')
  const choose = async (name, match, shot) => {
    await page.locator('dialog[open]').last().getByRole('combobox', { name, exact: true }).click()
    if (shot) await snap(shot)
    await page.getByRole('option', { name: match }).first().click()
  }
  await choose('听书厂商', /硅基流动/, 'speakers')
  await snap('silicon')
  await page.getByLabel('硅基流动 API Key').fill(randomUUID())
  await choose('音色', /温柔女声/)
  await page.locator('.studioTabs button').last().click()
  await choose('绘图厂商', /火山方舟/, 'painters')
  await snap('ark')
  await page.getByLabel('火山方舟 API Key').fill(randomUUID())
  await page.locator('.studioTabs button').first().click()
  await choose('听书厂商', /MiniMax 中国大陆/)
  const key = randomUUID()
  await page.getByLabel('MiniMax API Key').fill(key)
  await button('保存设置').click()
  await page.locator('.studioSetup').waitFor({ state: 'hidden' })
  assert((await api('/studio')).ready.includes('minimax'))
  const settings = await api('/studio')
  assert.equal(settings.speech.silicon.voice, 'claire')
  assert.equal(settings.painter, 'ark')
  assert.deepEqual(settings.ready, ['minimax', 'silicon', 'ark'])
  await page.goto(server + '/#/')
  await button('管理《' + book.title + '》').click()
  await button('更换封面').click()
  await button('山雪').click()
  await snap('presets')
  assert(await page.getByLabel('本地封面图片').isHidden())
  await page
    .getByLabel('本地封面图片')
    .setInputFiles({ name: 'test.webp', mimeType: 'image/webp', buffer: fixture })
  await page.locator('.jacketPhoto').waitFor()
  await page.getByRole('switch', { name: '印上书名' }).click()
  await snap('jacket')
  await button('保存封面').click()
  await page.locator('.openBook .jacketPhoto').first().waitFor()
  const backup = await api('/backup')
  assert(!JSON.stringify(backup).includes(key))
  const art = backup.works[0].book_covers[0].art
  assert(art.startsWith('data:image/jpeg;base64,'))
  const restored = await api('/books/import', 'POST', backup)
  assert.equal((await api('/books/' + restored.imported[0].id + '/cover')).art, art)
  assert(!JSON.stringify(await api('/books?view=shelf')).includes(art))
  console.log('PASS upload, title overlay, shelf, cover restoration, credential-free backup')
  await page.goto(server + '/#/book/' + book.id)
  await button('听书').waitFor()
  await snap('read-audio')
  await button('听书').click()
  await page.locator('.listenHead .jacketPhoto').waitFor()
  await page.getByText(/播放会分段发送/).waitFor()
  assert.equal(spoken, 0)
  await snap('listen')
  await button('开始听书').click()
  await button('暂停').click()
  await button('1.25×').click()
  await button('继续播放').click()
  await button('下一段').click()
  await button('暂停').waitFor()
  await button('上一段').click()
  await button('暂停').waitFor()
  assert.equal(spoken, 2)
  await button('收起').click()
  await page.locator('.miniPlayer').waitFor()
  await snap('mini')
  await button('停止听书').click()
  await button('听书').click()
  await page.getByRole('switch', { name: '自动连播已写章节' }).click()
  await page.getByLabel('听书段落').press('End')
  await button('开始听书').click()
  await button('暂停').waitFor()
  await page.evaluate(() => window.lastPlayer.dispatchEvent(new Event('ended')))
  await page
    .locator('.listenHead')
    .getByText(/第 2 章/)
    .waitFor()
  await button('暂停').waitFor()
  assert.equal(spoken, 4)
  await button('关闭').click()
  console.log('PASS explicit auto-advance to next saved chapter')
  await button('更多操作').click()
  await button('更换封面').click()
  const provider = page.locator('.painterInfo b')
  await provider.filter({ hasText: '火山方舟' }).click()
  await button('绘图设置').click()
  await choose('绘图厂商', /MiniMax 中国大陆/)
  await choose('图片比例', /7:10/)
  await button('保存设置').click()
  await provider.filter({ hasText: 'MiniMax' }).waitFor()
  assert.equal((await api('/studio')).imageFrames.minimax, '7:10')
  await choose('图片比例', /自定义像素/)
  await page.getByLabel('图片宽').fill('519')
  assert(await button('生成一张').isDisabled())
  await page.getByLabel('图片宽').fill('960')
  await page.getByLabel('图片高').fill('1280')
  await button('交换宽高').click()
  assert.equal(await page.getByLabel('图片宽').inputValue(), '1280')
  await page.setViewportSize({ width: 320, height: 716 })
  await button('交换宽高').scrollIntoViewIfNeeded()
  await snap('frame-small')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(painted, 0)
  const download = async (label, ext) => {
    const wait = page.waitForEvent('download')
    await button(label).click()
    const d = await wait
    assert(d.suggestedFilename().endsWith(ext))
    return readFileSync(await d.path())
  }
  const closeTop = () =>
    page.locator('dialog[open]').last().getByRole('button', { name: '关闭', exact: true }).click()
  await button('预览与下载').click()
  assert.deepEqual(await download('下载封面', '.jpg'), Buffer.from(art.split(',')[1], 'base64'))
  await closeTop()
  await button('生成一张').click()
  await button('下载原图').waitFor()
  assert.equal(painted, 1)
  await snap('original')
  assert.deepEqual(await download('下载原图', '.webp'), fixture)
  await button('放大图片').click()
  await button('缩小图片').click()
  await button('封面效果').click()
  await snap('proof')
  const proof = await download('下载封面', '.jpg')
  assert.equal(proof.subarray(0, 3).toString('hex'), 'ffd8ff')
  assert.deepEqual(
    await page.locator('.artWindow img').evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [630, 900],
  )
  await button('原图').click()
  await page.evaluate(() => {
    window.WeiwanFiles = {
      save: (path, name) => {
        window.nativeDownload = { path, name }
      },
    }
  })
  await button('下载原图').click()
  await page.waitForFunction(() => !!window.nativeDownload)
  const { path, name } = await page.evaluate(() => {
    delete window.WeiwanFiles
    return window.nativeDownload
  })
  assert.match(name, /[.]webp$/)
  assert.match(path, /^\/api\/studio\/download\/[a-f0-9-]{36}[.]webp$/)
  const response = await fetch(server + path)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture)
  assert.equal((await fetch(server + path)).status, 404)
  for (const [width, height] of [
    [320, 716],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await snap('original-' + width)
    await button('调整封面').click()
    await snap('proof-' + width)
    await button('原图').click()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await closeTop()
  await snap('paint')
  if (process.env.WEIWAN_FIXTURE_PAINTER === '1') {
    await closeTop()
    await page.reload()
    await button('更多操作').click()
    await button('更换封面').click()
    await button('查看原图 1').click()
    assert.deepEqual(await download('下载原图', '.webp'), fixture)
    await button('调整封面').click()
    await button('用作封面').click()
    await page.locator('.jacket').waitFor({ state: 'hidden' })
    const saved = (await api('/books/' + book.id + '/cover')).art
    assert.deepEqual(Buffer.from(saved.split(',')[1], 'base64'), proof)
    await button('更多操作').click()
    await button('更换封面').click()
    await button('删除原图 1').click()
    await button('确认删除').click()
    await page.locator('.artAlbum').waitFor({ state: 'hidden' })
    assert.equal((await api('/books/' + book.id + '/cover')).art, saved)
  }
  assert.equal(painted, 1)
  console.log('PASS preview, source bytes, JPEG proof, Android bridge request, retention and no paid retries')
  if (!(await page.locator('.jacket details').evaluate((d) => d.open))) await provider.click()
  await button('绘图设置').click()
  await choose('绘图厂商', /OpenAI 兼容/)
  await page.getByLabel('接口地址 · Base URL').fill('https://paint.example.com/v1')
  await page.getByLabel('绘图模型 ID').fill('paper-illustration')
  await page.getByRole('switch', { name: '直接返回图片' }).click()
  await choose('图片比例', /自定义比例/)
  await page.locator('.studioSetup').getByLabel('图片宽').fill('5')
  await page.locator('.studioSetup').getByLabel('图片高').fill('8')
  await page.getByLabel('OpenAI 兼容 API Key').fill(randomUUID())
  for (const width of [320, 1366, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 716 : 844 })
    await page.locator('.studioSetup').evaluate((e) => (e.closest('.dialogBody').scrollTop = 0))
    await snap('compatible-' + width)
  }
  await button('保存设置').click()
  await provider.filter({ hasText: 'OpenAI 兼容' }).waitFor()
  assert((await page.locator('.painterInfo').textContent()).includes('paint.example.com'))
  const compatible = await api('/studio')
  await api('/studio', 'PUT', { ...compatible, painter: 'ark' })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await provider.filter({ hasText: '火山方舟' }).waitFor()
  await api('/studio', 'PUT', { ...(await api('/studio')), painter: 'compatible' })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await provider.filter({ hasText: 'OpenAI 兼容' }).waitFor()
  await button('生成一张').scrollIntoViewIfNeeded()
  await snap('custom-cover')
  await button('生成一张').click()
  if (process.env.WEIWAN_FIXTURE_PAINTER === '1') {
    await button('重试下载').waitFor()
    assert.equal(await button('生成一张').count(), 0)
    await snap('retry-download')
    await button('重试下载').click()
  }
  assert.deepEqual(await download('下载原图', '.webp'), fixture)
  await closeTop()
  assert.equal(painted, process.env.WEIWAN_FIXTURE_PAINTER === '1' ? 3 : 2)
  console.log('PASS compatible endpoint, re-focus, download and three widths')
  await button('恢复默认').click()
  await button('保存封面').click()
  await page.locator('.jacket').waitFor({ state: 'hidden' })
  assert.equal((await api('/books/' + book.id + '/cover')).art, null)
  for (const [width, height] of [
    [320, 716],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await button('听书').click()
    await snap('listen-' + width)
    await button('音色与密钥').click()
    await choose('听书厂商', /硅基流动/, 'providers-' + width)
    await snap('settings-' + width)
    await button('保存设置').click()
    await page.getByText(/播放会分段发送正文至 硅基流动/).waitFor()
    await button('关闭').click()
  }
  await check()
  console.log(
    'PASS audio playback, pause, speed, cache, previous/next, minimize, stop, illustration, reset, three viewports',
  )
} finally {
  await driver.close()
}
