// Live end-to-end validation. Uses the model bound to the planner on the test server.
import { browser, server, api, dir } from './driver.mjs'
import { writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { page, driver, shot, button, check } = await browser()
try {
  const idea = process.env.TEST_IDEA
    ? JSON.parse(readFileSync(process.env.TEST_IDEA, 'utf8'))
    : {
        user_premise: '守钟人在最后一次敲钟时，听见城外有一口一模一样的钟。',
        genre: '奇幻',
        target_chapter_words: 820,
      }
  await page.goto(server)
  await page.getByLabel('一句话灵感').fill(idea.user_premise)
  await button('开始创作').click()
  await page.getByText('创作偏好', { exact: true }).click()
  await page.getByLabel('题材', { exact: true }).fill(idea.genre)
  await page.getByLabel('单章目标字数').fill(String(idea.target_chapter_words))
  if (process.env.TEST_DRAFT) {
    const draft = JSON.parse(readFileSync(process.env.TEST_DRAFT, 'utf8'))
    assert(draft.master_outline)
    await page.evaluate((d) => sessionStorage.setItem('weiwan.genesis.draft', JSON.stringify(d)), draft)
    await page.reload()
  } else {
    const reply = page.waitForResponse((r) => r.url().endsWith('/api/books/genesis'), { timeout: 480000 })
    await button('生成开书方案').click()
    const response = await reply
    const draft = await response.json()
    assert(response.ok(), draft.error)
    writeFileSync(dir + '/draft.json', JSON.stringify(draft))
  }
  await button('先存入书架').waitFor()
  await shot('draft')
  const title = await page.getByLabel('书名', { exact: true }).inputValue()
  const confirmation = page.waitForResponse((r) => r.url().endsWith('genesis/confirm'))
  await button('先存入书架').click()
  const res = await confirmation
  const data = await res.json()
  assert(res.ok(), data.error)
  assert.equal(data.book.title, title)
  assert.equal(data.chapters.length, 3)
  assert.equal(data.volumes.length, 1)
  assert(data.volumes[0].outline)
  const lore = await api('/books/' + data.book.id + '/lore')
  assert(lore.filter((x) => x.category === 'character').length >= 3)
  assert(lore.filter((x) => x.category === 'rule').length >= 3)
  console.log(
    '开书成功',
    title,
    data.book.id,
    data.chapters.map((c) => c.title),
    lore.map((l) => l.name),
  )
  writeFileSync(dir + '/book-id', data.book.id)
  await page.goto(server + '/#/')
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
  await shot('book-on-shelf')
  await check()
} finally {
  await driver.close()
}
