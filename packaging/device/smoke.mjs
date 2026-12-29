// Run only against a fresh, isolated instance started by this test run.
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'

// Test the actual bundled HTTP client, credential store and backup serializer
// without sending prompts or generated test credentials to an external service.
async function checkProfile(api) {
  const key = randomUUID()
  let count = 0
  const fixture = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    if (
      req.url !== '/v1/chat/completions' ||
      req.headers.authorization !== 'Bearer ' + key ||
      req.headers['x-weiwan-window'] ||
      JSON.parse(text).model !== 'local-check'
    ) {
      res.writeHead(400).end()
      return
    }
    count++
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: '连接成功' }, finish_reason: 'stop' }] }))
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  let profile
  try {
    const model = {
      name: '本机验收',
      model_name: 'local-check',
      api_key: key,
      base_url: 'http://127.0.0.1:' + fixture.address().port + '/v1',
      roles: ['planner', 'writer', 'archivist'],
      temperature: 0.7,
      top_p: 1,
      max_tokens: 2048,
      context_limit: 8192,
    }
    const probe = await api('/llm-profiles/test', 'POST', { input: model })
    assert.equal(typeof probe.ms, 'number')
    assert.deepEqual(await api('/llm-profiles'), [])
    profile = await api('/llm-profiles', 'POST', model)
    assert(!JSON.stringify(profile).includes(key))
    assert.equal(profile.profiles[0].defaults.length, 3)
    const test = await api('/llm-profiles/' + profile.id + '/test', 'POST', {})
    assert.equal(test.reply, '连接成功')
    assert.equal(count, 2)
    const backup = JSON.stringify(await api('/backup'))
    assert(!backup.includes(key) && !backup.includes('api_key'))
    console.log('PASS local model endpoint, three roles and credential-free backup')
  } finally {
    fixture.close()
    fixture.closeAllConnections()
    if (profile) await api('/llm-profiles/' + profile.id, 'DELETE', {})
  }
}
const home = process.argv[2]
const launch = new URL(readFileSync(join(home, 'window.txt'), 'utf8').trim())
const sampleDir = resolve(process.argv[3])
assert.equal(launch.hostname, '127.0.0.1')
assert.match(launch.hash, /^#open=[a-f0-9]{64}$/)
const out = process.env.TEST_OUTPUT
const base = launch.origin
assert.equal((await fetch(base + '/api/books')).status, 403)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 850 }, locale: 'zh-CN' })
  const errors = []
  page.setDefaultTimeout(40000)
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(launch.href)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.getByText('我的书架', { exact: true }).waitFor()
  assert(!page.url().includes('open='))
  const local = async (path, method = 'GET', body) =>
    page.evaluate(
      async ([path, method, body]) => {
        const r = await fetch('/api' + path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        return { status: r.status, data: await r.json() }
      },
      [path, method, body],
    )
  const api = async (...args) => {
    const r = await local(...args)
    assert(r.status >= 200 && r.status < 300, r.data?.error)
    return r.data
  }
  const books = await api('/books')
  assert.equal((await api('/health')).version, '1.10.1')
  await page.getByRole('heading', { name: '我的书架' }).waitFor()
  for (const file of [
    'radio.webp',
    'margins.svg',
    'afternoon.webp',
    'inkling.webp',
    'writing.webp',
    'genres.svg',
    'song-bold.woff2',
    'song-regular.woff2',
    'hei-regular.woff2',
    'hei-bold.woff2',
    'song-regular-ext.woff2',
    'song-bold-ext.woff2',
    'hei-regular-ext.woff2',
    'hei-bold-ext.woff2',
    'opening.webp',
    'still.webp',
    'arrival.js',
  ]) {
    const image = await fetch(base + '/' + file)
    assert(image.ok)
    assert.deepEqual(
      Buffer.from(await image.arrayBuffer()),
      readFileSync(new URL('../../apps/web/public/' + file, import.meta.url)),
    )
  }
  for (const sample of ['Tide', 'Tomorrow']) {
    const res = await fetch(base + '/samples/' + sample + '.json')
    assert(res.ok)
    assert.match(res.headers.get('content-type'), /application\/json/)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(join(sampleDir, sample + '.json')))
  }
  assert.equal((await api('/llm-profiles')).length, 0)
  if (process.env.CHECK_RESTART) {
    assert.equal(books.length, 2)
    const book = await api('/books/' + books.find((b) => b.title === '退潮后，请签收').id)
    assert.equal(book.branches.length, 4)
    const activeShelf = await api('/books?view=shelf')
    assert.equal(activeShelf.find((b) => b.id === book.book.id).branch_count, 4)
    assert.equal(book.book.progress_index, 2)
    assert(Math.abs(book.book.progress_pct - 0.51) < 0.001)
    console.log('PASS cold restart, two saved novels, four timelines and chapter 2 bookmark')
  } else {
    assert.equal(books.length, 0)
    let id
    for (const file of ['Tomorrow.json', 'Tide.json']) {
      await page.goto(base + '/#/settings/data')
      await page.getByText('书架备份', { exact: true }).waitFor()
      await page.locator('input[type=file]').setInputFiles(join(sampleDir, file))
      const response = page.waitForResponse((r) => r.url().endsWith('/books/import'))
      await button('确认导入').click()
      const loaded = await response
      assert(loaded.ok(), 'Failed to import ' + file)
      id = (await loaded.json()).imported[0].id
      await page.getByText('已成功导入 1 本作品', { exact: true }).waitFor()
      await button('查看书架').click()
      await page.getByText('我的书架', { exact: true }).waitFor()
    }
    assert.equal((await api('/books')).length, 2)
    await page.locator('.openBook').nth(1).waitFor()
    await page.evaluate(() => document.fonts.ready)
    if (out) await page.screenshot({ path: out + '/shelf.png' })
    const first = await api('/books/' + id)
    assert.equal(first.branches.length, 4)
    assert.equal(first.book.word_count, 3165)
    const backup = await api('/backup')
    assert.equal(backup.works.length, 2)
    const bad = structuredClone(backup)
    bad.works[1].chapters[0].parent_chapter_id = bad.works[1].chapters[0].id
    assert.equal((await local('/books/import', 'POST', bad)).status, 400)
    assert.equal((await api('/books')).length, 2)
    const copy = await api('/books/import', 'POST', backup)
    for (const b of copy.imported) await api('/books/' + b.id, 'DELETE', {})
    assert.equal((await api('/books')).length, 2)
    await page.goto(base + '/#/book/' + id)
    await page.locator('.prose').waitFor()
    await page.reload()
    await page.locator('.prose').waitFor()
    await page.waitForTimeout(900)
    assert((await page.locator('.prose').textContent()).includes('许汀'))
    if (out) await page.screenshot({ path: out + '/reader.png' })
    await page.goto(base + '/#/settings/data')
    await page.getByText('书架备份', { exact: true }).waitFor()
    const dl = page.waitForEvent('download')
    await button('备份整个书架').click()
    const data = JSON.parse(readFileSync(await (await dl).path(), 'utf8'))
    assert.equal(data.works.length, 2)
    await page.waitForTimeout(600)
    await api('/chapters/' + first.chapters[1].id + '/progress', 'PUT', {
      branch_id: first.book.active_branch_id,
      pct: 0.51,
    })
    console.log(
      'PASS empty profiles, import, read, reload, branches, nested transactions, bad backup rollback, browser download, bookmark',
    )
  }
  const shelf = await api('/books?view=shelf')
  assert.equal(shelf.length, 2)
  const tide = shelf.find((b) => b.title === '退潮后，请签收')
  assert(tide.progress_title && tide.progress_index === 2)
  const path = '/books/' + tide.id
  const original = readFileSync(new URL('../../apps/web/public/jacket-city.webp', import.meta.url))
  const stage = await api('/studio/download', 'POST', {
    src: 'data:image/webp;base64,' + original.toString('base64'),
  })
  assert.equal((await fetch(base + stage.path)).status, 403)
  const bytes = await page.evaluate(async (url) => {
    const result = await fetch(url)
    return [result.headers.get('content-type'), Array.from(new Uint8Array(await result.arrayBuffer()))]
  }, stage.path)
  assert.equal(bytes[0], 'image/webp')
  assert.deepEqual(Buffer.from(bytes[1]), original)
  assert.deepEqual(await api(path + '/originals'), [])
  console.log('PASS local picker image bytes and per-book gallery')
  const results = await api(path + '/passages', 'POST', {
    branch_id: tide.active_branch_id,
    through: 2,
    q: '许汀',
  })
  assert.deepEqual(
    results.items.map((hit) => hit.chapter_index),
    [2, 1],
  )
  const entries = await api(path + '/lore?category=character&limit=2')
  assert.equal(entries.items.length, 2)
  assert(entries.total >= 3)
  // Force a rebuild of the SQLite reference index in an isolated copy.
  const copyId = (await api('/books/import', 'POST', await api(path + '/export?format=json'))).imported[0].id
  const copyPath = '/books/' + copyId
  try {
    const w = await api(copyPath)
    const form = {
      name: '测试中的旧票根',
      category: 'item',
      static_profile: '只保存在副本中',
      branch_id: w.book.active_branch_id,
    }
    await api(copyPath + '/lore', 'POST', form)
    const subset = await api(copyPath + '/lore?category=item&q=' + encodeURIComponent('旧票根'))
    assert.equal(subset.items.length, 1)
    assert.equal(subset.items[0].name, form.name)
    const src = await api('/chapters/' + w.chapters[0].id)
    const replacement = '新稿。\n' + src.content
    const edition = await api('/chapters/' + src.id + '/editions', 'POST', {
      branch_id: w.book.active_branch_id,
      revision: src.revision,
      start: 0,
      end: src.content.length,
      whole: true,
      excerpt: src.content,
      replacement,
      title: '修订稿',
    })
    const draft = '/chapters/' + edition.chapter_id
    assert.equal((await api(draft)).content, replacement)
    const [old] = await api(draft + '/revisions')
    assert.equal(old.title, src.title)
    assert.equal(old.content, src.content)
    const restored = await api(draft + '/revisions/' + old.id + '/restore', 'POST', {})
    const originalPath = '/chapters/' + restored.chapter_id
    assert.equal((await api(originalPath)).content, src.content)
    assert.equal((await api(originalPath + '/revisions'))[0].content, replacement)
    console.log('PASS local edit, previous title and text, restore with revised draft retained')
  } finally {
    await api(copyPath, 'DELETE', {})
  }
  console.log('PASS 1.10.1 sample assets, bookshelf, passage search, pagination and derived snapshot index')
  await checkProfile(api)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
