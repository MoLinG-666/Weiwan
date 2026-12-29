import { browser, server, api, dir } from './driver.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const original = JSON.parse(readFileSync(dir + '/book-backup.json', 'utf8'))
const id = (await api('/books/import', 'POST', original)).imported[0].id
const path = '/books/' + id
const { driver, page, button, check } = await browser()
try {
  const book = await api(path)
  page.on('request', (req) => {
    if (req.url().endsWith('/progress')) console.log('bookmark request:', req.postDataJSON().pct)
  })
  async function mark() {
    return page.evaluate(() => ({
      scrollY,
      bar: document.querySelector('.readLine i')?.style.width,
      height: document.body.scrollHeight,
    }))
  }
  async function saved(pct) {
    for (let attempt = 0; attempt < 48; attempt++) {
      const state = await api(path)
      if (Math.abs(state.book.progress_pct - pct) < 0.001) return
      await page.waitForTimeout(200)
    }
    assert.fail('书签未更新到 ' + pct)
  }
  await api('/chapters/' + book.chapters[0].id + '/progress', 'PUT', {
    branch_id: book.book.active_branch_id,
    pct: 0,
  })
  await page.goto(server + '/#/book/' + id)
  const prose = page.locator('.prose')
  await prose.waitFor()
  await page.waitForTimeout(750)
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal((await api(path)).book.progress_pct, 0)
  await page.evaluate(() =>
    scrollTo(
      0,
      Math.round((document.querySelector('.prose').getBoundingClientRect().bottom - innerHeight + 32) * 0.48),
    ),
  )
  await saved(0.48)
  const last = (await api(path)).book.progress_pct
  assert(Math.abs(last - 0.48) < 0.02)
  const before = await page.evaluate(() => scrollY)
  await page.reload()
  await prose.waitFor()
  await page.waitForFunction((y) => Math.abs(scrollY - y) <= 2, before)
  assert(Math.abs((await page.evaluate(() => scrollY)) - before) <= 2)
  await button('目录').first().click()
  const changed = page.waitForResponse((res) => res.url().endsWith('/chapters/' + book.chapters[0].id))
  await page.locator('.tocItem').first().click()
  await changed
  await page.waitForFunction(() => document.querySelector('.readLine i')?.style.width.startsWith('48'))
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  console.log('after jump', await mark())
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(700)
  console.log('after scroll', await mark())
  await saved(1)
  const end = await api(path)
  assert.equal(end.book.progress_pct, 1)
  await button('回到章首').click()
  await page.waitForFunction(() => scrollY === 0)
  await saved(0)
  const begin = await api(path)
  assert.equal(begin.book.progress_pct, 0)
  assert.equal(begin.chapters[0].read_pct, 1)
  console.log('PASS 阅读起点、48% 恢复、重复跳转和已读标志')
  await check()
} finally {
  await driver.close()
  await api(path, 'DELETE')
}
