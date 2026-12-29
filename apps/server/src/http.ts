import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { join } from 'node:path'
import { z } from '@weiwan/shared'
import { HttpError } from './config.js'
import { settingsRouter } from './profiles.js'
import { library } from './library.js'
import { jobs } from './jobs.js'
import { branches } from './branches.js'
import { governance } from './governance.js'
import { prefetch } from './prefetch.js'
import { studio } from './studio.js'
import { transfer } from './backup.js'
export function createApp(web: string | RequestHandler, protect?: RequestHandler) {
  const app = express()
  if (protect) app.use(protect)
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const host = req.hostname
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return res.status(403).send('仅支持本机访问')
    res.set('X-Content-Type-Options', 'nosniff')
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    if (/^\/api(?:\/|$)/i.test(req.path)) {
      res.set('Cache-Control', 'no-store')
      const origin = req.get('Origin')
      if (origin && origin !== 'http://' + req.get('host') && origin !== 'https://' + req.get('host'))
        return res.status(403).json({ error: '请求来源不匹配' })
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.is('application/json'))
        return res.status(415).json({ error: '请使用 JSON 请求' })
    }
    next()
  })
  app.use(express.json({ limit: '128mb' }))
  app.get('/api/health', (_, res) => {
    res.json({ ok: true, name: '未完书局', version: '1.10.0' })
  })
  app.use('/api', settingsRouter, library, jobs, branches, governance, transfer, prefetch, studio)
  app.use('/api', (_, res) => {
    res.status(404).json({ error: '未找到接口' })
  })
  if (typeof web === 'string') {
    app.use(express.static(web))
    app.get('/{*path}', (_, res) => {
      res.sendFile(join(web, 'index.html'))
    })
  } else app.use(web)
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) {
      res.end()
      return
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: err.issues
          .slice(0, 4)
          .map((i) => i.path.join('.') + ' ' + i.message)
          .join('，'),
      })
      return
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message })
      return
    }
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      res.status(409).json({ error: '同类中已有重名项目，请修改名称' })
      return
    }
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: '请求内容超过 128 MB' })
      return
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON 解析失败' })
      return
    }
    console.error(err.code || err.name, err.stack?.split('\n').slice(1, 4).join('\n'))
    res.status(500).json({ error: '本地服务处理失败，请检查终端日志' })
  }
  app.use(errors)
  return app
}
