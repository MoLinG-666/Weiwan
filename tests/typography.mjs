// An empty test library only. Simulate uncommon book titles and force all WOFF2
// files to decode, even when a compatible desktop font is installed locally.
import assert from 'node:assert/strict'
import { browser, server, api } from './driver.mjs'
assert.equal(new URL(server).hostname, '127.0.0.1')
assert.deepEqual(await api('/books'), [])
assert.deepEqual(await api('/llm-profiles'), [])
const { page, driver, check, shot, button } = await browser()
page.setDefaultTimeout(90000)
try {
  await page.goto(server)
  await button('试读《明天的底片》').waitFor()
  const status = await page.evaluate(async () =>
    Promise.all(
      ['song-bold', 'song-regular', 'hei-regular', 'hei-bold']
        .flatMap((face) => [face, face + '-ext'])
        .map(async (kind) => {
          const f = new FontFace('Test CJK', 'url(/' + kind + '.woff2)')
          await f.load()
          return f.status
        }),
    ),
  )
  assert.deepEqual(status, Array(8).fill('loaded'))
  const input = await (await fetch(server + '/samples/Tomorrow.json')).json()
  const width = [320, 360, 384, 390, 440, 540, 680, 681, 768, 800, 834, 1024, 1101, 1366]
  const names = [
    '灯',
    '有一天我在一张旧照片里，看见了十年后的自己',
    '一'.repeat(160),
    '月亮从海面上升起',
    '星河 🌙 星河',
    'Daybreak at the forgotten post office',
    'WhenTheLastBookstoreClosed',
  ]
  for (const title of names) {
    input.works[0].books[0].title = title
    await api('/books/import', 'POST', input)
  }
  await page.reload()
  await button('列表视图').waitFor()
  for (const view of ['网格视图', '列表视图']) {
    await button(view).click()
    for (const w of width) {
      await page.setViewportSize({ width: w, height: 825 })
      const fits = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.bookCard')]
        return (
          cards.length === 7 &&
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          cards.every((card) => {
            const box = card.getBoundingClientRect()
            const manage = card.querySelector('.icon').getBoundingClientRect()
            const title = card.querySelector('h3').getBoundingClientRect()
            return (
              box.left >= 0 &&
              box.right <= innerWidth &&
              (manage.left >= title.right + 2 || manage.top >= title.bottom - 1)
            )
          })
        )
      })
      assert(fits, view + ' ' + w)
      if ([320, 1366].includes(w)) await shot(view + w)
    }
  }
  console.log(
    'PASS all eight embedded font files, two layouts and seven title styles at ' + width.length + ' widths',
  )
  await check()
} finally {
  await driver.close()
}
