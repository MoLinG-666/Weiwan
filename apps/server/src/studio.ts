import { Router } from 'express'
import {
  CoverArt,
  imageEndpoint,
  StudioConfig,
  Studios,
  z,
  type StudioStatus,
  type Studio,
} from '@weiwan/shared'
import { check, uid, now } from './config.js'
import { atomic, many, must, one, run, setting, setSetting } from './db.js'
import { generateMedia } from './media.js'
import { seal, unseal } from './profiles.js'

export const studio: Router = Router()
const configKey = 'studio.config'
const secretKey = (provider: Studio) => 'studio.secret.' + provider

// Bind the 1.7 credential to its original region before changing either selection.
function config(): StudioStatus {
  const raw = JSON.parse(setting(configKey, '{}'))
  if (!raw.revision) {
    const provider = raw.region === 'global' ? 'international' : 'minimax'
    const migrated = StudioConfig.parse({
      speaker: provider,
      painter: provider,
      speech: { [provider]: { voice: raw.voice, model: raw.model } },
    })
    atomic(() => {
      setSetting(configKey, JSON.stringify({ ...migrated, revision: uid() }))
      if (setting('studio.secret')) {
        setSetting(secretKey(provider), setting('studio.secret'))
        run("DELETE FROM settings WHERE key='studio.secret'")
      }
    })
    return config()
  }
  return {
    ...StudioConfig.parse(raw),
    revision: raw.revision,
    ready: Studios.options.filter((p) => !!setting(secretKey(p))),
  }
}
studio.get('/studio', (_, res) => res.json(config()))
const changes = StudioConfig.extend({
  revision: z.string().uuid(),
  keys: z
    .record(
      Studios,
      z
        .string()
        .trim()
        .max(4096)
        .regex(/^[\x21-\x7e]*$/),
    )
    .default({}),
})
function current(revision: string) {
  const s = config()
  check(s.revision === revision, '听书或绘图设置已更改，请重新打开面板后再试', 409)
  return s
}
studio.put('/studio', (req, res) => {
  const { keys, revision, ...input } = changes.parse(req.body)
  const prior = current(revision)
  if (input.painter === 'compatible' || keys.compatible) {
    check(input.imageBase && input.images.compatible, '请填写兼容接口地址和绘图模型 ID')
  }
  if (imageEndpoint(prior.imageBase) !== imageEndpoint(input.imageBase) && !keys.compatible)
    keys.compatible = ''
  atomic(() => {
    for (const p of Studios.options) {
      const key = keys[p]
      if (key !== undefined) setSetting(secretKey(p), seal(key))
    }
    setSetting(configKey, JSON.stringify({ ...input, revision: uid() }))
  })
  res.json(config())
})
for (const kind of ['speaker', 'painter'] as const) {
  const speak = kind === 'speaker'
  studio.post(speak ? '/studio/speak' : '/studio/illustrate', async (req, res) => {
    const s = current(z.string().uuid().parse(req.body?.revision))
    const input = z
      .string()
      .trim()
      .min(1)
      .max(speak ? 1000 : 1200)
      .parse(req.body?.[speak ? 'text' : 'prompt'])
    const book = speak ? undefined : z.string().uuid().optional().parse(req.body?.bookId)
    if (book) {
      must('SELECT id FROM books WHERE id=?', book)
      const { count, bytes } = must<{ count: number; bytes: number }>(
        'SELECT count(*) AS count, coalesce(sum(length(image)),0) AS bytes FROM cover_originals WHERE book_id=?',
        book,
      )
      check(
        count < 100 && bytes < 256 * 1024 * 1024,
        '本书的原图库已满。请先下载并删除一些原图，再继续绘图。',
        409,
      )
    }
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const result = await generateMedia(s, kind, input, unseal(setting(secretKey(s[kind]))), controller.signal)
    if (book && 'src' in result && result.src) {
      // Keep the paid result even if the client goes away before decoding it.
      const { src } = result
      const item = { id: uid(), created: now(), mime: src.slice(5, src.indexOf(';')) }
      try {
        run(
          'INSERT INTO cover_originals(id,book_id,created,mime,image) VALUES (?,?,?,?,?)',
          item.id,
          book,
          item.created,
          item.mime,
          Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'),
        )
      } catch {
        // A full disk or a concurrently deleted book must not hide a usable image.
        return res.json({ src, unsaved: true })
      }
      return res.json({ src, item })
    }
    if (!controller.signal.aborted) res.json(result)
  })
}
studio.get('/books/:id/cover', (req, res) => {
  const row = one<{ art: string }>('SELECT art FROM book_covers WHERE book_id=?', req.params.id)
  res.json({ art: row?.art ?? null })
})
studio.put('/books/:id/cover', (req, res) => {
  const { art } = z.object({ art: CoverArt.nullable() }).parse(req.body)
  const id = req.params.id
  must('SELECT id FROM books WHERE id=?', id)
  const stamp = uid()
  if (art === null) run('DELETE FROM book_covers WHERE book_id=?', id)
  else run('INSERT OR REPLACE INTO book_covers(book_id,art,stamp) VALUES(?,?,?)', id, art, stamp)
  res.json({ cover: art && art.length > 1 ? stamp : art })
})

const album = '/books/:id/originals'
const picture = album + '/:image'
studio.get(album, (req, res) => {
  res.json(
    many(
      'SELECT id,created,mime,thumb FROM cover_originals WHERE book_id=? ORDER BY rowid DESC',
      req.params.id,
    ),
  )
})
studio.get(picture, (req, res) => {
  const row = must<{ image: Uint8Array; mime: string }>(
    'SELECT image,mime FROM cover_originals WHERE book_id=? AND id=?',
    req.params.id,
    req.params.image,
  )
  res.json({ src: 'data:' + row.mime + ';base64,' + Buffer.from(row.image).toString('base64') })
})
studio.put(picture, (req, res) => {
  const thumb = z
    .string()
    .max(24000)
    .regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/)
    .parse(req.body?.thumb)
  run('UPDATE cover_originals SET thumb=? WHERE book_id=? AND id=?', thumb, req.params.id, req.params.image)
  res.json({ ok: true })
})
studio.delete(picture, (req, res) => {
  const removed = run('DELETE FROM cover_originals WHERE book_id=? AND id=?', req.params.id, req.params.image)
  check(removed.changes, '原图不存在或已删除', 404)
  res.json({ ok: true })
})

// Android's system picker needs a local URL that survives the activity transition.
// Hold only the current export in memory. A cancelled save expires without a file.
let pending: { name: string; mime: string; bytes: Buffer } | undefined
studio.post('/studio/download', (req, res) => {
  const src = z.string().max(28_000_000).parse(req.body?.src)
  const match = /^data:image\/(jpeg|png|webp);base64,/.exec(src)
  check(match, '图片格式不支持')
  const format = match[1]
  const bytes = Buffer.from(src.slice(match[0].length), 'base64')
  check(
    format === 'jpeg'
      ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
      : format === 'png'
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
    '图片格式不匹配',
  )
  const name = uid() + '.' + (format === 'jpeg' ? 'jpg' : format)
  pending = { name, mime: 'image/' + format, bytes }
  setTimeout(() => {
    if (pending?.name === name) pending = undefined
  }, 600000).unref()
  res.json({ path: '/api/studio/download/' + name })
})
studio.get('/studio/download/:name', (req, res) => {
  const data = pending
  check(data && data.name === req.params.name, '下载已过期，请重新选择下载', 404)
  if (req.method === 'GET') pending = undefined
  res.type(data.mime).send(data.bytes)
})
