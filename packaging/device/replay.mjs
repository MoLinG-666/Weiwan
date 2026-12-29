// Exercise the public UI and SSE pipeline from a packaged, isolated test
// instance. Replays local sample material through a loopback protocol fixture.
// This test is never packaged. No credentials. Optional TEST_WIKI=1 asks
// Chinese Wikipedia for one fixed public term at planning and writing time.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
const home = process.argv[2]
const researchEnabled = process.env.TEST_WIKI === '1'
const prompts = []
const expectedCalls = researchEnabled ? 6 : 4
const launch = new URL(readFileSync(join(home, 'window.txt'), 'utf8').trim())
assert.equal(launch.hostname, '127.0.0.1')
assert.match(launch.hash, /^#open=[0-9a-f]{64}$/)
const book = JSON.parse(
  readFileSync(new URL('../../apps/web/public/samples/Tomorrow.json', import.meta.url), 'utf8'),
).works[0]
const b = book.books[0],
  v = book.volumes[0]
const chapters = book.chapters
  .filter((c) => c.status === 'completed')
  .sort((a, b) => a.chapter_index - b.chapter_index)
const first = chapters[0]
// A sentence boundary becomes a progress reminder. The ending is never clipped.
const count = (s) => Array.from(s.replace(/\s/g, '')).length
const head = Array.from(first.content).slice(0, 1300).join('')
const opening = head + '海'.repeat(1999 - count(head)) + '。'
const ending = '风'.repeat(1030) + '。'
first.content = opening + ending
let turns = 0
const identity = (category) =>
  book.lore_entries
    .filter((l) => l.category === category)
    .slice(0, 5)
    .map((l) => ({ name: l.name, static_profile: l.static_profile }))
const draft = {
  title: '测试书架 · ' + b.title,
  title_candidates: ['雨后的相馆'],
  synopsis: b.synopsis,
  master_outline: b.master_outline,
  initial_characters: identity('character'),
  world_rules: identity('rule'),
  initial_chapters: chapters.map((c) => JSON.parse(c.beat_sheet_json)),
  first_volume: { title: v.title, outline: v.outline, end_chapter: v.end_chapter },
}
const archive = {
  chapter_summary: first.summary,
  timeline_marker: first.timeline_marker,
  character_updates: [{ name: draft.initial_characters[0].name, dynamic_state: '已到达照相馆' }],
  new_lore_entries: [],
  foreshadowing_updates: { resolved: [], planted: [] },
  consistency_warnings: [],
  next_branch_options: book.branch_options.filter((o) => o.source_chapter_id === first.id),
}
let requests = 0
let finish
const continuation = new Promise((resolve) => {
  finish = resolve
})
const fixture = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  if (
    req.url !== '/v1/chat/completions' ||
    body.model !== 'fixture' ||
    req.headers.authorization ||
    req.headers['x-weiwan-window']
  ) {
    res.writeHead(400).end()
    return
  }
  requests++
  prompts.push(body)
  const search = body.messages[0].content.includes('为小说查证')
  if (body.stream && !body.response_format) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const emit = (content, reason = null) =>
      res.write(
        'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }] }) + '\n\n',
      )
    const chunks = Array.from(++turns === 1 ? opening : ending)
    if (researchEnabled) {
      emit('<thi')
      emit('nk>不可出现在小说')
      emit('中</th')
      emit('ink>')
    }
    emit(chunks.slice(0, 100).join(''))
    await continuation
    for (let offset = 100; offset < chunks.length; offset += 125) {
      emit(chunks.slice(offset, offset + 125).join(''))
      await delay(90)
    }
    emit('', 'stop')
    res.end('data: [DONE]\n\n')
    return
  }
  const value = search ? { query: '京杭大运河' } : requests === (researchEnabled ? 2 : 1) ? draft : archive
  const content = (researchEnabled ? '<think>隐藏内容</think>' : '') + JSON.stringify(value)
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const packet = { choices: [{ delta: { content }, finish_reason: 'stop' }] }
    res.end('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n')
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }))
})
fixture.listen(0, '127.0.0.1')
await once(fixture, 'listening')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' })
  page.setDefaultTimeout(65000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(launch.href)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const api = (path, method = 'GET', data) =>
    page.evaluate(
      async ([path, method, data]) => {
        const r = await fetch('/api' + path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: data === undefined ? undefined : JSON.stringify(data),
        })
        const value = await r.json()
        if (!r.ok) throw Error(value.error)
        return value
      },
      [path, method, data],
    )
  await page.getByText('我的书架', { exact: true }).waitFor()
  const previous = await api('/books')
  assert(
    previous.length === 0 ||
      (previous.length === 2 &&
        previous.every((item) => ['明天的底片', '退潮后，请签收'].includes(item.title))),
  )
  assert.deepEqual(await api('/llm-profiles'), [])
  const written = await api('/llm-profiles', 'POST', {
    name: '回放验证',
    model_name: 'fixture',
    ...(researchEnabled && { web_search: 'wiki', reasoning_effort: 'high' }),
    base_url: 'http://127.0.0.1:' + fixture.address().port + '/v1',
    roles: ['writer', 'archivist', 'planner'],
    temperature: 0.6,
    top_p: 1,
    context_limit: 1_048_576,
    max_tokens: 943_718,
  })
  let created
  try {
    await page.reload()
    await page.locator('a[href="#/new"]').first().click()
    await page.getByLabel('核心灵感').fill(b.user_premise)
    if (researchEnabled) {
      await page.locator('.writingOptions summary').click()
      await button('一三交替').click()
      await page.getByRole('switch', { name: '群像叙事' }).click()
    }
    const planned = page.waitForResponse((r) => r.url().endsWith('/books/genesis'))
    await button('生成开书方案').click()
    assert.equal((await planned).status(), 200)
    await button('开写第一章').waitFor()
    if (researchEnabled) {
      assert.match(await page.locator('.sourceList').textContent(), /京杭大运河/)
      assert.match(prompts[1].messages.at(-1).content, /河道|运河/)
      assert.match(prompts[1].messages.at(-1).content, /轮流成为场景中心/)
    }
    assert.equal(await page.getByLabel('书名', { exact: true }).inputValue(), draft.title)
    const confirmed = page.waitForResponse((r) => r.url().endsWith('/books/genesis/confirm'))
    await button('开写第一章').click()
    const saved = await (await confirmed).json()
    created = saved.book.id
    await page.waitForFunction(() => document.querySelector('.prose.streaming')?.textContent.length > 40)
    const partial = await page.locator('.prose').textContent()
    assert(first.content.startsWith(partial))
    const work = await api('/books/' + created)
    assert(work.task)
    const resumed = page.waitForResponse((r) => r.url().endsWith('/tasks/' + work.task.id + '/stream'))
    await page.reload()
    const streamResponse = await resumed
    assert(streamResponse.ok())
    await page.waitForFunction(
      (prefix) => document.querySelector('.prose')?.textContent.startsWith(prefix),
      partial,
    )
    finish()
    await page.locator('.options button').first().waitFor()
    assert.equal(await streamResponse.finished(), null)
    const end = await api('/books/' + created)
    assert.equal(end.book.chapter_count, 1)
    assert.equal(await page.locator('.prose').textContent(), first.content)
    assert.equal(await page.locator('.options button').count(), 3)
    const chapter = await api('/chapters/' + end.chapters[0].id)
    assert.equal(chapter.summary, first.summary)
    assert.equal(count(chapter.content), 3031)
    assert.equal(turns, 2)
    assert.match(prompts.at(-2).messages[0].content, /全章目标 3000 字.*已写 2000 字.*还余约 1000 字/)
    assert(prompts.at(-2).messages[1].content.includes(opening.slice(-200)))
    assert(JSON.stringify(prompts.at(-1)).includes(ending))
    console.log('PASS 2000 progress injection, 3000 target, 3031 saved and archived')
    assert.equal(chapter.status, 'completed')
    assert((await api('/books/' + created + '/lore')).some((l) => l.dynamic_state === '已到达照相馆'))
    assert.equal(requests, expectedCalls)
    for (const p of prompts) {
      assert.equal(p.max_tokens, p.messages[0].content.includes('为小说查证') ? 1536 : 943_718)
    }
    const snapshot = await api('/chapters/' + end.chapters[0].id + '/context-snapshot')
    assert.equal(snapshot.checkpoints[0].written, 2000)
    assert.equal(snapshot.output_limit, 943_718)
    assert(snapshot.input_estimate <= 104_858)
    console.log('PASS 943718 output budget across planning, writing, archive and stored snapshot')
    if (!researchEnabled && process.env.TEST_OUTPUT) {
      await button('故事手记').click()
      await page.getByRole('tab', { name: '透视镜' }).click()
      const reminder = page.locator('.lens').getByText(/篇幅提醒/)
      await reminder.waitFor()
      assert.match(await reminder.textContent(), /3,000.*2,000/)
      await reminder.scrollIntoViewIfNeeded()
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({
        path: join(process.env.TEST_OUTPUT, 'chapter-reminder.png'),
        animations: 'disabled',
      })
      await button('关闭').click()
    }
    if (researchEnabled) {
      assert(prompts.every((p) => p.reasoning_effort === 'high'))
      assert.equal(snapshot.research.status, 'found')
      assert.equal(snapshot.thinking, 'high')
      assert.equal(snapshot.research.query, '京杭大运河')
      assert(snapshot.research.sources.length > 0)
      assert.match(prompts[3].messages[0].content, /一三交替/)
      assert.match(prompts[3].messages[0].content, /轮流成为场景中心/)
      assert(prompts[3].messages[1].content.includes(snapshot.research.sources[0].title))
      assert(!JSON.stringify(snapshot).includes('不可出现在小说'))
      await button('故事手记').click()
      await page.getByRole('tab', { name: '透视镜' }).click()
      await page.locator('.lens .sourceList summary').click()
      await page.locator('.sourceList article').first().waitFor()
      assert.match(await page.locator('.lens').textContent(), /思考设置 · 深入/)
      await page.locator('.lens').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
      await page.evaluate(() => document.fonts.ready)
      if (process.env.TEST_OUTPUT)
        await page.screenshot({
          path: join(process.env.TEST_OUTPUT, 'chapter-sources.png'),
          animations: 'disabled',
        })
      assert(await page.locator('.sourceList').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      await button('关闭').click()
      console.log('PASS automatic public query, live encyclopedia, planner, writer and persisted sources')
    }
    const excerpt = await page.locator('.prose').evaluate((el) => {
      window.scrollTo(0, 0)
      const nodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.length > 7)
      const selected = new Range()
      selected.setStart(nodes[0], 2)
      selected.setEnd(nodes[1], 6)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(selected)
      return selected.toString()
    })
    assert.equal(excerpt, first.content.slice(2, 2 + excerpt.length))
    const tools = page.getByRole('toolbar', { name: '选段操作' })
    await tools.waitFor()
    const rect = await tools.boundingBox()
    assert(rect.y >= 760 && rect.y + rect.height <= 845 && rect.width === 390)
    await button('摘录').click()
    assert.equal(await page.locator('.quote').textContent(), excerpt)
    await page.getByLabel('条目名称').fill('回放选段')
    await button('加入故事圣经').click()
    await page.getByRole('dialog', { name: '摘录为设定' }).waitFor({ state: 'hidden' })
    const lore = (await api('/books/' + created + '/lore')).find((l) => l.name === '回放选段')
    assert(lore.user_locked && lore.category === 'foreshadowing')
    assert.equal(lore.static_profile, excerpt)
    assert.equal(await page.locator('.prose').textContent(), first.content)
    const shelf = page.waitForResponse((r) => r.url().endsWith('/books?view=shelf'))
    await button('回到书架').click()
    await page.getByText('我的书架', { exact: true }).waitFor()
    assert((await (await shelf).json()).some((b) => b.id === created && b.chapter_count === 1))
    await button('打开《' + draft.title + '》').waitFor()
    assert.equal(await page.locator('.bookCard').count(), previous.length + 1)
    assert.equal(requests, expectedCalls)
    assert.deepEqual(errors, [])
    console.log(
      'PASS packaged planner, write, reconnect, archive, identical text, character, 3 choices and locked multiline excerpt (loopback replay)',
    )
  } catch (error) {
    console.error('Failed after %d model requests', requests)
    if (process.env.TEST_OUTPUT)
      await page.screenshot({ path: join(process.env.TEST_OUTPUT, 'replay-failure.png') })
    throw error
  } finally {
    finish()
    if (created) await api('/books/' + created, 'DELETE', {})
    await api('/llm-profiles/' + written.id, 'DELETE', {})
  }
} finally {
  finish()
  await browser.close()
  fixture.close()
  fixture.closeAllConnections()
}
