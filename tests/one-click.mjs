// Live model path. Always point this at a disposable, configured test server.
import { browser, server, api, dir } from './driver.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const { driver, page, button, check, shot } = await browser()
try {
  const premise = '山间最后一家照相馆，洗出来的底片总比现实早一天。今天，店主在照片里看见了自己失踪的妹妹。'
  await page.goto(server)
  await page.getByLabel('一句话灵感').fill(premise)
  await button('开始创作').click()
  await page.getByText('创作偏好', { exact: true }).click()
  await page.getByLabel('单章目标字数').fill('980')
  await page.getByLabel('题材', { exact: true }).fill('悬疑')
  const composing = page.waitForResponse((r) => r.url().endsWith('/api/books/genesis'), { timeout: 480000 })
  await button('生成开书方案').click()
  const draftRes = await composing
  const draft = await draftRes.json()
  assert(draftRes.ok(), draft.error)
  console.log('立项', draft.title, draft.initial_characters.length, draft.world_rules.length)
  assert.equal(draft.initial_chapters.length, 3)
  await button('开写第一章').waitFor()
  await shot('genesis-complete')
  const confirm = page.waitForResponse((r) => r.url().endsWith('/api/books/genesis/confirm'))
  await button('开写第一章').click()
  const saved = await (await confirm).json()
  const id = saved.book.id
  writeFileSync(dir + '/book-id', id)
  await page.waitForFunction(
    () => document.querySelector('.prose.streaming')?.textContent.length > 40,
    null,
    { timeout: 250000 },
  )
  const partial = await page.locator('.prose').textContent()
  const before = await api('/books/' + id)
  assert(before.task)
  console.log('刷新前', partial.length, '字', before.task.stage)
  await shot('stream')
  const connect = page.waitForResponse((r) => r.url().endsWith('/tasks/' + before.task.id + '/stream'), {
    timeout: 60000,
  })
  await page.reload()
  assert((await connect).ok())
  await page.waitForFunction(
    (prefix) => document.querySelector('.prose')?.textContent.startsWith(prefix),
    partial,
  )
  await page.waitForSelector('.options button', { timeout: 480000 })
  assert.equal(await page.locator('.options button').count(), 3)
  const after = await api('/books/' + id)
  assert(!after.task)
  assert.equal(after.book.chapter_count, 1)
  const c = await api('/chapters/' + after.chapters[0].id)
  assert(c.summary && c.timeline_marker)
  assert.equal(c.status, 'completed')
  assert.equal(await page.locator('.prose').textContent(), c.content)
  console.log('PASS 一键开写、刷新接回、全文一致、三张走向卡', c.word_count, c.summary.length)
  await shot('new-chapter')
  await check()
} finally {
  await driver.close()
}
