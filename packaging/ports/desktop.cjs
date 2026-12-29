const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const mac = process.platform === 'darwin'
const base = mac
  ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')
const home = path.join(base, 'Weiwan')
process.umask(0o077)
fs.mkdirSync(home, { recursive: true, mode: 0o700 })
const handoff = path.join(home, 'window.txt')
const valid = /^http:\/\/127\.0\.0\.1:\d+\/#open=[a-f0-9]{64}$/
function read() {
  try {
    const value = fs.readFileSync(handoff, 'utf8')
    if (valid.test(value)) return value
  } catch {}
}
function open(url) {
  // Avoid putting the window ticket in process arguments.
  const file = path.join(home, 'launch-' + randomUUID() + '.html')
  fs.writeFileSync(
    file,
    '<!doctype html><meta charset="utf-8"><title>未完书局</title><script>location.replace(' +
      JSON.stringify(url) +
      ')</script>',
    { flag: 'wx' },
  )
  const opener = spawn(mac ? '/usr/bin/open' : 'xdg-open', [pathToFileURL(file).href], { stdio: 'ignore' })
  opener.on('error', () => console.error('无法打开默认浏览器'))
  opener.on('exit', (code) => {
    if (code) console.error('请检查系统默认浏览器')
  })
  setTimeout(() => fs.rmSync(file, { force: true }), 30000)
}
async function main() {
  const existing = read()
  if (existing) {
    const url = new URL(existing)
    try {
      const res = await fetch(url.origin + '/api/health', {
        headers: { 'X-Weiwan-Window': url.hash.slice(6) },
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      })
      if (res.ok && (await res.json()).name === '未完书局') return open(existing)
    } catch {}
  }
  process.argv[2] = home
  process.argv[3] = '--desktop'
  const start = Date.now()
  require('./reader.cjs')
  const poll = setInterval(() => {
    const url = read()
    if (url && url !== existing) {
      clearInterval(poll)
      open(url)
    } else if (Date.now() - start > 20000) {
      console.error('未能打开书库，请稍后重试')
      process.exit(1)
    }
  }, 120)
}
void main()
