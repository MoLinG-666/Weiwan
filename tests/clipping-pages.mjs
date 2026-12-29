// Run in a separate empty library. Exercise a deletion before the next offset is fetched.
import { browser, api, server } from './driver.mjs'
import assert from 'node:assert/strict'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const sample = await (await fetch(server + '/samples/Tomorrow.json')).json()
const book = (await api('/books/import', 'POST', sample)).imported[0]
const path = '/books/' + book.id,
  details = await api(path)
const chapter = await api('/chapters/' + details.chapters[0].id)
const branch = details.book.active_branch_id
const list = path + '/clippings?branch_id=' + branch
for (let n = 0; n < 43; n++) {
  const start = n * 2,
    end = start + 350
  const excerpt = chapter.content.slice(start, end)
  assert.equal(
    (
      await api('/chapters/' + chapter.id + '/clippings', 'POST', {
        start,
        end,
        excerpt,
        branch_id: branch,
        revision: chapter.revision,
      })
    ).saved,
    true,
  )
}
const all = async (list) => {
  const items = []
  for (let row = 0; row < 60; row += 20) {
    const r = await api(list + '&offset=' + row)
    items.push(...r.items)
    if (!r.more) break
  }
  return items
}
const clips = await all(list)
const ordered = await all(list + '&order=chapter')
assert.equal((await api(list + '&order=chapter')).total, 43)
assert.equal((await api(list + '&q=xyzunknown')).total, 0)
assert.deepEqual(
  ordered.map((x) => x.start),
  Array.from({ length: 43 }, (_, i) => i * 2),
)
await assert.rejects(api(list + '&order=unrecognized'))
assert.equal(new Set(clips.map((c) => c.id)).size, 43)
assert.equal((await all(list + '&q=' + encodeURIComponent(chapter.title))).length, 43)
console.log('PASS 43 unique clippings across 3 result pages, search by chapter')
const { page, button, driver, check, shot } = await browser()
page.setDefaultTimeout(120000)
try {
  await page.setViewportSize({ width: 320, height: 693 })
  await page.goto(server)
  await button('查看《' + book.title + '》的书摘').click()
  const visible = async (n) =>
    page.waitForFunction((n) => document.querySelectorAll('.clipping').length === n, n)
  await visible(20)
  await button('展开').first().click()
  await button('收起').waitFor()
  await shot('expanded-narrow')
  await button('收起').click()
  await button('更多书摘').click()
  await visible(40)
  await button('移除书摘').nth(24).click()
  await button('确认移除').click()
  await visible(39)
  await button('更多书摘').click()
  await visible(42)
  const actual = await page.locator('.clipping blockquote').allTextContents()
  assert.deepEqual(
    actual,
    clips.filter((c, i) => i !== 24).map((c) => c.excerpt),
  )
  assert.equal(await button('更多书摘').count(), 0)
  const backup = await api('/backup')
  const copy = (await api('/books/import', 'POST', backup)).imported[0]
  const cloned = await api('/books/' + copy.id)
  const cloneItems = await all('/books/' + copy.id + '/clippings?branch_id=' + cloned.book.active_branch_id)
  assert.equal(cloneItems.length, 42)
  assert.deepEqual(cloneItems.map((c) => c.excerpt).sort(), [...actual].sort())
  assert.equal(
    cloneItems.some((c) => clips.some((d) => d.id === c.id)),
    false,
  )
  await check()
  console.log(
    'PASS 320px expand, collapse, paging after deleting from page two, 42 clippings retained after full-library import',
  )
} finally {
  await driver.close()
}
