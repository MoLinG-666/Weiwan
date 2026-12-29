const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { createServer } = require('node:http')

const home = process.argv[2]
if (!home || !path.isAbsolute(home)) throw Error('Missing private application directory')
fs.mkdirSync(home, { recursive: true, mode: 0o700 })
const handoff = path.join(home, 'window.txt')
function announce(text) {
  const tmp = handoff + '.' + process.pid
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, handoff)
}
function fail(error) {
  const code = String(error?.code || error?.name || 'START')
    .replace(/[^a-z0-9_]/gi, '')
    .slice(0, 60)
  announce('ERROR ' + code)
  console.error('Startup error', code, error?.message?.slice(0, 180))
}
function start() {
  for (const key of Object.keys(process.env)) if (key.startsWith('NOVEL_')) delete process.env[key]
  process.env.NOVEL_DATA_DIR = path.join(home, 'data')
  const { db, claimStore } = require('../../apps/server/src/db.ts')
  const { createApp } = require('../../apps/server/src/http.ts')
  const files = require('weiwan-pages')
  const release = claimStore(process.platform === 'android' || process.argv[3] === '--ios')
  const desktop = process.argv[3] === '--desktop'
  let windows = 0
  let lastWindow = Date.now()
  const token = randomBytes(32).toString('hex')
  const preferred = path.join(home, 'port.txt')
  const fontFile = path.join(__dirname, 'fonts.bin')
  const assets = new Map(
    Object.entries(files).map(([name, [type, base64]]) => [
      name,
      typeof base64 === 'string' ? { type, body: Buffer.from(base64, 'base64') } : { type, range: base64 },
    ]),
  )
  const app = createApp(
    (req, res) => {
      if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405)
      const asset = assets.get(req.path)
      if (!asset) return res.sendStatus(404)
      if (req.path === '/' || req.path === '/bridge.js') res.set('Cache-Control', 'no-store')
      if (asset.range) {
        const { start, end } = asset.range
        res
          .type(asset.type)
          .set('Content-Length', String(end - start + 1))
          .set('Cache-Control', 'private, max-age=86400')
        if (req.method === 'HEAD') return res.end()
        const stream = fs.createReadStream(fontFile, { start, end })
        stream.on('error', () => res.destroy())
        res.on('close', () => stream.destroy())
        return stream.pipe(res)
      }
      if (desktop && req.path === '/bridge.js')
        return res
          .type(asset.type)
          .send(Buffer.concat([asset.body, Buffer.from('\n;(' + watchDesktop.toString() + ')()')]))
      res.type(asset.type).send(asset.body)
    },
    (req, res, next) => {
      if (/^\/api(?:\/|$)/i.test(req.path) && req.get('X-Weiwan-Window') !== token)
        return res.status(403).json({ error: '请从未完书局的应用图标重新打开。' })
      if (desktop && req.path === '/api/window' && req.method === 'GET' && req.hostname === '127.0.0.1') {
        windows++
        res.on('close', () => {
          windows--
          lastWindow = Date.now()
        })
        res.set({ 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
        res.flushHeaders()
        return
      }
      next()
    },
  )
  const server = createServer(app)
  if (desktop) {
    const stop = () => {
      server.closeAllConnections()
      process.exit(0)
    }
    setInterval(() => {
      if (
        !windows &&
        Date.now() - lastWindow > 120000 &&
        !db.prepare("SELECT 1 FROM tasks WHERE status='running' LIMIT 1").get()
      )
        stop()
    }, 15000).unref()
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
  }
  server.requestTimeout = 300000
  let port = 0
  try {
    const old = Number(fs.readFileSync(preferred, 'utf8'))
    if (Number.isInteger(old) && old > 1024 && old < 65536) port = old
  } catch {
    /* first launch */
  }
  const listen = () => server.listen(port, '127.0.0.1')
  server.on('error', (error) => {
    if (port && ['EADDRINUSE', 'EACCES'].includes(error.code)) {
      port = 0
      listen()
    } else fail(error)
  })
  server.once('listening', () => {
    try {
      const address = server.address()
      fs.writeFileSync(preferred, String(address.port), { mode: 0o600 })
      announce('http://127.0.0.1:' + address.port + '/#open=' + token)
    } catch (error) {
      fail(error)
      server.close()
    }
  })
  process.once('exit', () => {
    if (desktop) fs.rmSync(handoff, { force: true })
    release()
    db.close()
  })
  if (process.platform === 'win32') {
    // The native host owns this pipe. The child stops even if its window was closed abnormally.
    process.stdin.on('end', () => {
      server.close(() => process.exit(0))
      server.closeAllConnections()
      setTimeout(() => process.exit(0), 1500).unref()
    })
    process.stdin.resume()
  }
  listen()
}
async function watchDesktop() {
  for (;;) {
    try {
      const res = await window.fetch('/api/window')
      if (!res.ok) return
      await res.text()
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
}
try {
  start()
} catch (error) {
  fail(error)
}
