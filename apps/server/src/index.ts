import { claimStore, db } from './db.js'
import { join } from 'node:path'
import { port, root } from './config.js'
import { createApp } from './http.js'
const app = createApp(join(root, 'apps/web/dist'))
const release = claimStore()
process.once('exit', () => {
  release()
  db.close()
})
const server = app.listen(port, '127.0.0.1', () => console.log('未完书局 · http://127.0.0.1:' + port))
server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(
    err.code === 'EADDRINUSE' ? '端口 ' + port + ' 已被占用，请在 .env 文件中指定其他 PORT。' : err.message,
  )
  process.exit(1)
})
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close(() => process.exit(0))
    server.closeAllConnections()
    setTimeout(() => process.exit(0), 1200).unref()
  })
