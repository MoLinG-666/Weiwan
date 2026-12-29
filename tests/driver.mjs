import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
export const server = process.env.TEST_URL || 'http://127.0.0.1:4389'
export const dir = process.env.TEST_OUTPUT || 'test-results'
mkdirSync(dir, { recursive: true })
export async function browser() {
  const driver = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const page = await driver.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const errors = []
  page.on('response', (r) => {
    if (!r.ok() && r.status() !== 304) console.error(r.status(), r.url())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.setDefaultTimeout(24000)
  async function shot(name) {
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false,
      '页面超出屏幕 ' + name,
    )
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const check = async () => {
    assert.deepEqual(errors, [])
    await driver.close()
  }
  return { driver, page, shot, button, errors, check }
}
export async function api(path, method = 'GET', payload) {
  const res = await fetch(server + '/api' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(payload ?? {}),
  })
  const data = await res.json()
  assert(res.ok, data?.error || String(res.status))
  return data
}
