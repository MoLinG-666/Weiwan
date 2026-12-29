// Read-only toward existing books. Run on a fresh server with no configured model.
import { browser, api, server, dir } from './driver.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const sample = process.env.SAMPLE_DIR
assert(sample, 'Set SAMPLE_DIR to the folder with Tide.json and Tomorrow.json')
assert.equal((await api('/books')).length, 0)
assert.equal((await api('/llm-profiles')).length, 0)
const { page, button, check, driver, shot } = await browser()
try {
  await page.goto(server)
  await page.getByText('我的书架', { exact: true }).waitFor()
  await page.waitForLoadState('networkidle')
  await shot('empty')
  for (const name of ['Tomorrow', 'Tide']) {
    await page.goto(server + '/#/settings/data')
    await page.getByText('书架备份', { exact: true }).waitFor()
    const path = join(sample, name + '.json')
    const data = JSON.parse(readFileSync(path, 'utf8')).works[0]
    await page.locator('input[type=file]').setInputFiles(path)
    const saved = page.waitForResponse((r) => r.url().endsWith('/books/import'))
    await button('确认导入').click()
    const result = await saved
    const payload = await result.json()
    assert(result.ok(), payload.error)
    const id = payload.imported[0].id
    const w = await api('/books/' + id)
    assert.equal(w.book.title, data.books[0].title)
    assert.equal(w.book.chapter_count, 3)
    assert.equal(w.book.progress_index, 1)
    assert.equal(w.book.progress_pct, 0)
    assert.equal(w.branches.length, data.branches.length)
    assert((await api('/books/' + id + '/outlines')).chapters.length >= 1)
    for (const c of w.chapters.filter((c) => c.status === 'completed')) {
      const value = await api('/chapters/' + c.id)
      assert.equal(value.options.length, 3)
      assert(value.summary.length >= 150 && value.summary.length <= 250)
      assert.equal(
        value.content,
        data.chapters.find(
          (row) => row.chapter_index === c.chapter_index && row.branch_id === data.books[0].active_branch_id,
        ).content,
      )
    }
    if (name === 'Tide') writeFileSync(dir + '/book-id', id)
    await page.getByText('已成功导入 1 本作品', { exact: true }).waitFor()
    await button('查看书架').click()
    await page.getByRole('heading', { name: w.book.title, exact: true }).waitFor()
  }
  await page.waitForLoadState('networkidle')
  await shot('library')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  await page.setViewportSize({ width: 320, height: 640 })
  await shot('small')
  await button('列表视图').click()
  await shot('list-small')
  await button('网格视图').click()
  await page.getByText('退潮后，请签收', { exact: true }).last().click()
  await page.locator('.prose').waitFor()
  await page.waitForFunction(() => document.body.innerText.includes('退潮后的挂号信'))
  await page.waitForTimeout(500)
  await shot('narrow-reader')
  await button('目录').first().click()
  await page.locator('.tocItem').nth(2).click()
  await page.waitForSelector('.options button')
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(600)
  await shot('narrow-end')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForTimeout(800)
  await shot('director-mobile')
  await page.goto(server + '/#/settings/data')
  await page.getByText('书架备份', { exact: true }).waitFor()
  const download = page.waitForEvent('download')
  await button('备份整个书架').click()
  const file = await download
  const all = JSON.parse(readFileSync(await file.path(), 'utf8'))
  assert.equal(all.works.length, 2)
  assert.equal(all.models.length, 0)
  await check()
  console.log('PASS 交付样书导入、两本正文核对、章节草纲、320 与 390 像素页面、整库导出')
} finally {
  await driver.close()
}
