import { WebSocket, WebSocketServer } from 'ws'
import { test, after, afterEach } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import {
  countWords,
  ModelInput,
  StudioConfig,
  Studios,
  Speakers,
  Painters,
  studioHosts,
  imageEndpoint,
  type StudioStatus,
  type Snapshot,
} from '@weiwan/shared'

const dir = mkdtempSync(join(tmpdir(), 'weiwan-studio-'))
process.env.NOVEL_DATA_DIR = dir
process.env.NOVEL_MODEL = ''
const { realtime } = await import('../apps/server/src/realtime.js')
const { dataDir } = await import('../apps/server/src/config.js')
assert.equal(dataDir, dir)
const { writeProse, progressPrompt } = await import('../apps/server/src/prose.js')
const { createApp } = await import('../apps/server/src/http.js')
const { db, setting, setSetting } = await import('../apps/server/src/db.js')
const { backup } = await import('../apps/server/src/backup.js')
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
after(() => {
  db.close()
  rmSync(dir, { force: true, recursive: true })
})
const model = {
  id: 'demo',
  ...ModelInput.parse({
    name: 'fixture',
    model_name: 'demo',
    base_url: 'http://localhost',
    roles: ['writer'],
    max_tokens: 943718,
    context_limit: 1048576,
    temperature: 0.7,
    top_p: 1,
  }),
}

const { seal } = await import('../apps/server/src/profiles.js')
const frame = (target: number, s: string) =>
  ({
    messages: [
      { role: 'system', content: progressPrompt(target, countWords(s)) },
      { role: 'user', content: s },
    ],
    layers: [],
    hits: [],
    model: 'demo',
    created_at: '',
    budget: 50000,
    input_estimate: s.length,
    output_limit: 943718,
  }) as Snapshot
async function run(rounds: string[][], target = 3000, prefix = '', stream = true) {
  let text = prefix
  const requests: any[] = []
  const snapshot = frame(target, prefix)
  globalThis.fetch = async (_, init) => {
    const chunks = rounds[requests.length]
    requests.push(JSON.parse(String(init?.body)))
    if (!chunks) throw Error('unexpected continuation')
    if (!stream) return Response.json({ choices: [{ message: { content: chunks.join('') } }] })
    return new Response(
      chunks
        .map((content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
        .join('') + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  await writeProse(
    model,
    snapshot,
    target,
    prefix,
    new AbortController().signal,
    (part) => {
      text += part
    },
    (s) => frame(target, s),
  )
  assert.equal(requests.length, rounds.length)
  return { text, requests, snapshot }
}
test('chapter targets never clip long endings or reject an over-target resume', async () => {
  for (const stream of [true, false]) {
    const body = '雨'.repeat(5999) + '。'
    assert.equal((await run([[body]], 3000, '', stream)).text, body)
    const resumed = await run([['\n \ud83d', '\ude38  云\n水天']], 3000, '前'.repeat(3001), stream)
    assert(resumed.text.endsWith('\n 😸  云\n水天'))
    assert.match(resumed.requests[0].messages[0].content, /已达到目标/)
  }
})
test('target 3000 injects actual progress, previous text and remaining space after a full sentence', async () => {
  const first = '海'.repeat(1998) + '😸\n。'
  const end = '风'.repeat(1010) + '！'
  const { text, requests, snapshot } = await run([[first, '尾声应由下一次生成'], [end]])
  assert.equal(text, first + end)
  assert.equal(requests[1].messages[1].content, first)
  assert.match(requests[1].messages[0].content, /全章目标 3000 字.*已写 2000 字.*还余约 1000 字/)
  assert.equal(snapshot.checkpoints?.[0].written, 2000)
})
test('long chapters receive repeated reminders, preserve Unicode and stop on short answers', async () => {
  const { snapshot, text } = await run(
    [['海'.repeat(2499) + '。'], ['云'.repeat(2000) + '！'], ['最后一页。']],
    7500,
    '前'.repeat(500),
  )
  assert.deepEqual(
    snapshot.checkpoints?.map((p) => p.written),
    [3000, 5001],
  )
  assert(text.endsWith('最后一页。'))
  assert.equal((await run([['很短。']], 8000)).text, '很短。')
})
test('a user stop during a checkpoint cancels instead of starting another request', async () => {
  const control = new AbortController()
  globalThis.fetch = async () =>
    Response.json({ choices: [{ message: { content: '云'.repeat(2000) + '。' } }] })
  await assert.rejects(
    writeProse(
      model,
      frame(3000, ''),
      3000,
      '',
      control.signal,
      () => control.abort(),
      () => {
        throw Error('unexpected next turn')
      },
    ),
    { name: 'AbortError' },
  )
})
test('Realtime sends one request to the selected voice and joins PCM into a WAV', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  server.on('connection', (client) =>
    client.once('message', (raw) => {
      const packet = JSON.parse(raw.toString())
      assert.equal(packet.type, 'response.create')
      assert.equal(packet.response.audio.output.voice, 'marin')
      assert.equal(packet.response.input[0].content[0].text, '潮水。')
      for (const delta of ['AAA=', 'AQE='])
        client.send(JSON.stringify({ type: 'response.output_audio.delta', delta }))
      client.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }))
    }),
  )
  try {
    const key = crypto.randomUUID()
    const { wav } = await realtime(
      StudioConfig.parse({}).speech.openai,
      '潮水。',
      key,
      AbortSignal.timeout(6000),
      (url, options) => {
        assert.equal(url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini')
        assert.equal(options.headers?.Authorization, 'Bearer ' + key)
        return new WebSocket('ws://127.0.0.1:' + addr.port, options)
      },
    )
    const bytes = Buffer.from(wav, 'base64')
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.readUInt32LE(24), 24000)
    assert.equal(bytes.readUInt32LE(40), 4)
    assert.equal(bytes.subarray(44).toString('hex'), '00000101')
  } finally {
    server.close()
  }
})
test('picture dimensions match each provider and DNS can skip a private first result', async () => {
  const { resolveFrame, painterRatios } = await import('@weiwan/shared')
  const { publicImageAddress } = await import('../apps/server/src/media.js')
  assert.deepEqual(resolveFrame('minimax', 'image-01', '7:10'), { width: 840, height: 1200 })
  assert.deepEqual(resolveFrame('international', 'image-01', '32:18'), { ratio: '16:9' })
  assert(resolveFrame('minimax', 'image-01', '521x1024').error)
  assert.equal(resolveFrame('gemini', '', '7:10').error, '该模型只支持列表中的比例')
  for (const p of Painters.options)
    for (const r of painterRatios(p, '')) assert(!resolveFrame(p, '', r).error, p + ' ' + r)
  const local = { address: '198.18.1.1', family: 4 }
  const external = { address: '8.8.8.8', family: 4 }
  assert.equal(publicImageAddress([local, external]), external)
  assert.equal(publicImageAddress([local]), undefined)
})

test('normalize compatible image base and reject ambiguous URLs', () => {
  for (const suffix of ['', '/', '/v1/', '/v1/images/generations/'])
    assert.equal(imageEndpoint('https://example.com' + suffix), 'https://example.com/v1/images/generations')
  for (const url of [
    'file:///a',
    'http://example.com',
    'https://user@example.com',
    'https://example.com?key=x',
    'https://example.com/v1/chat/completions',
  ])
    assert.equal(imageEndpoint(url), undefined)
  assert.equal(
    imageEndpoint('http://127.0.0.1:3000/proxy/v2/'),
    'http://127.0.0.1:3000/proxy/v2/images/generations',
  )
})
test('migrate MiniMax, isolate credentials, reject stale settings, verify all REST formats and redact errors', async () => {
  const app = createApp(dir).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const addr = app.address()
  assert(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port + '/api/studio'
  const call = async (path: string, body: object, status = 200) => {
    const r = await realFetch(base + path, {
      method: path ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, status)
    return r.json() as Promise<any>
  }
  try {
    const keys = Object.fromEntries(Studios.options.map((p) => [p, crypto.randomUUID()]))
    setSetting(
      'studio.config',
      JSON.stringify({ region: 'global', voice: 'custom-id', model: 'speech-2.8-hd' }),
    )
    setSetting('studio.secret', seal(keys.international))
    let s = (await (await realFetch(base)).json()) as StudioStatus
    assert.equal(s.speaker, 'international')
    assert.equal(s.speech.international.voice, 'custom-id')
    assert.deepEqual(s.ready, ['international'])
    assert.equal(setting('studio.secret'), '')
    const prior = s.revision
    const { international, ...others } = keys
    assert.equal(s.imageBase, '')
    s = await call('', {
      ...s,
      imageBase: 'https://example.com/gateway/v1/',
      images: { ...s.images, compatible: 'a/model' },
      keys: others,
    })
    assert.deepEqual(s.ready, Studios.options)
    for (const p of Studios.options)
      assert(
        !JSON.stringify([s, backup(), setting('studio.config'), setting('studio.secret.' + p)]).includes(
          keys[p],
        ),
      )
    await call('/speak', { revision: prior, text: '云' }, 409)
    await call('', { ...s, revision: prior }, 409)
    await call('', { ...s, speaker: 'invalid' }, 400)
    let calls = 0
    const art = 'iVBORw0KGgo='
    for (const type of ['speaker', 'painter'] as const) {
      const speak = type === 'speaker'
      for (const provider of speak ? Speakers.options : Painters.options) {
        if (speak && provider === 'openai') continue
        s = await call('', { ...s, [type]: provider })
        globalThis.fetch = async (url, init) => {
          calls++
          const u = new URL(String(url))
          assert.equal(
            u.origin,
            provider === 'compatible' ? 'https://example.com' : 'https://' + studioHosts[provider],
          )
          assert.equal(init?.redirect, 'error')
          const headers = new Headers(init?.headers)
          const body = JSON.parse(String(init?.body))
          const key = keys[provider]
          assert(!JSON.stringify(body).includes(key))
          if (provider === 'gemini' || provider === 'eleven') {
            assert.equal(headers.get('authorization'), null)
            assert.equal(headers.get(provider === 'gemini' ? 'x-goog-api-key' : 'xi-api-key'), key)
          } else assert.equal(headers.get('authorization'), 'Bearer ' + key)
          if (provider === 'minimax' || provider === 'international') {
            assert.equal(u.pathname, speak ? '/v1/t2a_v2' : '/v1/image_generation')
            if (speak) assert.equal(body.voice_setting.voice_id, s.speech[s.speaker].voice)
            else assert.equal(body.n, 1)
            return Response.json({
              base_resp: { status_code: 0 },
              data: { audio: '494433', image_base64: [art] },
            })
          }
          if (speak) {
            if (provider === 'silicon') assert.equal(body.voice, 'FunAudioLLM/CosyVoice2-0.5B:alex')
            if (provider === 'eleven') assert(u.pathname.endsWith(s.speech.eleven.voice))
            if (provider === 'fish') assert.equal(headers.get('model'), s.speech.fish.model)
            assert.equal(body.text || body.input, '河边。')
            return new Response('ID3')
          }
          if (provider === 'gemini') {
            assert.equal(body.contents[0].parts[0].text, '云')
            return Response.json({
              candidates: [
                {
                  content: {
                    parts: [{ thought: true, inlineData: { data: 'no' } }, { inlineData: { data: art } }],
                  },
                },
              ],
            })
          }
          assert.equal(body.prompt, '云')
          if (provider === 'compatible') {
            assert.equal(u.pathname, '/gateway/v1/images/generations')
            assert.deepEqual(body, { model: 'a/model', prompt: '云', n: 1 })
          }
          if (provider === 'ark') assert.equal(body.response_format, 'b64_json')
          if (provider === 'openai') assert.equal(body.output_format, 'jpeg')
          return Response.json({ data: [{ b64_json: art }] })
        }
        if (speak) assert.equal((await call('/speak', { text: '河边。', revision: s.revision })).mp3, 'SUQz')
        else
          assert.equal(
            (await call('/illustrate', { prompt: '云', revision: s.revision })).src,
            'data:image/png;base64,' + art,
          )
      }
    }
    assert.equal(calls, 11)
    s = await call('', {
      ...s,
      imageBase: 'https://example.com/gateway/v1/images/generations',
      imageSize: '1024x1536',
    })
    assert(s.ready.includes('compatible'))
    globalThis.fetch = async (url, init) => {
      calls++
      if (init?.method === 'POST') {
        assert.equal(JSON.parse(String(init.body)).size, '1024x1536')
        return Response.json({ data: [{ url: '/a.png' }] })
      }
      assert.equal(init?.method, 'GET')
      assert.equal(String(url), 'https://example.com/a.png')
      assert(!new Headers(init.headers).has('authorization'))
      return new Response(Buffer.from(art, 'base64'))
    }
    assert.equal(
      (await call('/illustrate', { revision: s.revision, prompt: '云' })).src,
      'data:image/png;base64,' + art,
    )
    assert.equal(calls, 13)
    globalThis.fetch = async () => {
      calls++
      return Response.json({ data: [{ url: 'https://127.0.0.1/private' }] })
    }
    assert.match((await call('/illustrate', { revision: s.revision, prompt: '云' }, 502)).error, /公网/)
    assert.equal(calls, 14)
    s = await call('', { ...s, imageBase: 'https://another.example.org' })
    assert(!s.ready.includes('compatible') && s.ready.includes('openai'))
    await call('/illustrate', { revision: s.revision, prompt: '云' }, 400)
    assert.equal(calls, 14)
    s = await call('', { ...s, painter: 'openai' })
    s = await call('', { ...s, speaker: 'international', keys: { minimax: '' } })
    assert(!s.ready.includes('minimax') && s.ready.includes('international'))
    globalThis.fetch = async () =>
      Response.json({ base_resp: { status_code: 1008, status_msg: international } })
    const error = (await call('/speak', { revision: s.revision, text: '河' }, 502)).error
    assert.match(error, /余额/)
    assert(!error.includes(international))
    s = await call('', { ...s, speaker: 'minimax' })
    await call('/speak', { revision: s.revision, text: '河' }, 400)
    globalThis.fetch = async () => new Response('x', { headers: { 'Content-Length': '26000000' } })
    assert.match((await call('/illustrate', { prompt: '云', revision: s.revision }, 502)).error, /过大/)
  } finally {
    app.closeAllConnections()
    app.close()
  }
})

test('paid pictures survive edits, stay scoped to their book and never evict earlier pictures', async () => {
  const { readFileSync } = await import('node:fs')
  const { importBackup } = await import('../apps/server/src/backup.js')
  const sample = JSON.parse(readFileSync('apps/web/public/samples/Tomorrow.json', 'utf8'))
  const book = String(importBackup(sample).imported[0].id)
  const other = String(importBackup(sample).imported[0].id)
  const app = createApp(dir).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const addr = app.address()
  assert(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port + '/api'
  const album = '/books/' + book + '/originals'
  const call = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
    realFetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  try {
    const prior = (await (await call('/studio')).json()) as StudioStatus
    const { revision } = (await (
      await call('/studio', { ...prior, painter: 'minimax', keys: { minimax: crypto.randomUUID() } }, 'PUT')
    ).json()) as StudioStatus
    let calls = 0
    const bytes = readFileSync('apps/web/public/jacket-beacon.webp')
    const src = 'data:image/webp;base64,' + bytes.toString('base64')
    globalThis.fetch = async () => {
      calls++
      return Response.json({
        base_resp: { status_code: 0 },
        data: { image_base64: [bytes.toString('base64')] },
      })
    }
    const paint = (bookId: string) => call('/studio/illustrate', { revision, bookId, prompt: '夜航' })
    assert.equal((await paint(crypto.randomUUID())).status, 404)
    const first = (await (await paint(book)).json()) as { src: string; item: { id: string } }
    assert.equal(first.src, src)
    const path = album + '/' + first.item.id
    assert.equal((await paint(book)).status, 200)
    assert.deepEqual(await (await call(path)).json(), { src })
    assert.equal((await call(path.replace(book, other))).status, 404)
    assert.equal((await call(path.replace(book, other), {}, 'DELETE')).status, 404)
    const items = (await (await call(album)).json()) as { id: string }[]
    assert.equal(items.length, 2)
    assert.equal(items[1].id, first.item.id)
    assert(!JSON.stringify(items).includes('base64'))
    assert(!JSON.stringify(backup()).includes(first.item.id))
    assert.equal((await call(path, {}, 'DELETE')).status, 200)
    assert.equal((await call(path)).status, 404)
    const insert = db.prepare(
      "INSERT INTO cover_originals(id,book_id,created,mime,image) VALUES(?,?,'','image/webp',x'00')",
    )
    for (let i = 0; i < 99; i++) insert.run(crypto.randomUUID(), book)
    assert.equal((await paint(book)).status, 409)
    assert.equal(calls, 2)
    assert.equal((await call(album + '/' + items[0].id)).status, 200)
    assert.equal((await call('/books/' + book, {}, 'DELETE')).status, 200)
    assert.deepEqual(await (await call(album)).json(), [])
    db.exec(
      "CREATE TEMP TRIGGER no_space BEFORE INSERT ON cover_originals BEGIN SELECT RAISE(ABORT,'fixture'); END",
    )
    try {
      assert.deepEqual(await (await paint(other)).json(), { src, unsaved: true })
    } finally {
      db.exec('DROP TRIGGER no_space')
    }
    assert.equal(calls, 3)
    const current = (await (await call('/studio')).json()) as StudioStatus
    const config = (await (
      await call(
        '/studio',
        {
          ...current,
          painter: 'compatible',
          imageBase: 'https://example.com',
          images: { ...current.images, compatible: 'test' },
          imageBase64: true,
          keys: { compatible: crypto.randomUUID() },
        },
        'PUT',
      )
    ).json()) as StudioStatus
    let generations = 0,
      downloads = 0
    globalThis.fetch = async (_, init) => {
      if (init?.method === 'POST') {
        generations++
        const body = JSON.parse(String(init.body))
        assert.equal(body.size, '1200x1800')
        assert.equal(body.response_format, 'b64_json')
        return Response.json({ data: [{ url: '/original.png?token=secret' }] })
      }
      assert.equal(init?.method, 'GET')
      return ++downloads === 1 ? new Response('', { status: 503 }) : new Response(bytes)
    }
    const request = { bookId: other, revision: config.revision, prompt: '夜航' }
    assert.equal((await call('/studio/illustrate', { ...request, frame: '0:1' })).status, 400)
    const pending = (await (await call('/studio/illustrate', { ...request, frame: '1200x1800' })).json()) as {
      retry: string
    }
    assert(pending.retry)
    assert(!JSON.stringify(pending).includes('secret'))
    assert.deepEqual(await (await call('/books/' + other + '/pending-image')).json(), pending)
    assert.equal((await call('/studio/illustrate', request)).status, 409)
    const repeat = () => call('/studio/illustrate', { ...request, retry: pending.retry })
    assert.equal(((await (await repeat()).json()) as { src: string }).src, src)
    assert.equal((await repeat()).status, 410)
    assert.equal(generations, 1)
    assert.equal(downloads, 2)
  } finally {
    app.closeAllConnections()
    app.close()
  }
})
test('Android picker exports only the staged image with the right type and consumes it once', async () => {
  const app = createApp(dir).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const addr = app.address()
  assert(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port
  const stage = (src: string) =>
    realFetch(base + '/api/studio/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ src }),
    })
  try {
    assert.equal((await stage('data:image/jpeg;base64,iVBORw0KGgo=')).status, 400)
    let old = ''
    for (const [type, ext, content] of [
      ['image/jpeg', 'jpg', '/9j/'],
      ['image/png', 'png', 'iVBORw0KGgo='],
      ['image/webp', 'webp', 'UklGRgAAAABXRUJQ'],
    ]) {
      const src = 'data:' + type + ';base64,' + content
      const next = async () => ((await (await stage(src)).json()) as { path: string }).path
      old = await next()
      const path = await next()
      assert(path.endsWith('.' + ext))
      assert.equal((await realFetch(base + old)).status, 404)
      const r = await realFetch(base + path)
      assert.equal(r.headers.get('content-type'), type)
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), Buffer.from(content, 'base64'))
      assert.equal((await realFetch(base + path)).status, 404)
    }
  } finally {
    app.closeAllConnections()
    app.close()
  }
})
