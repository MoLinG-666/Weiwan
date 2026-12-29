import { requestOnce } from '../apps/server/src/model-fetch.js'
// The HTTP fixture exercises protocol edge cases only. Acceptance tests use a
// separately configured compatible language model for all actual novel content.
import test from 'node:test'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from '@weiwan/shared'
import { complete, structured } from '../apps/server/src/llm.js'
import type { Model } from '../apps/server/src/profiles.js'

type Body = Record<string, unknown>
async function fixture(
  respond: (body: Body, res: ServerResponse, n: number) => void,
  act: (model: Model, requests: Body[]) => Promise<void>,
) {
  const requests: Body[] = []
  const credential = randomUUID()
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.headers.authorization, 'Bearer ' + credential)
    let source = ''
    for await (const part of req) source += part
    const data = JSON.parse(source)
    requests.push(data)
    respond(data, res, requests.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  const model: Model = {
    id: 'local',
    model_name: 'fixture',
    base_url: 'http://127.0.0.1:' + address.port,
    api_key: credential,
    temperature: 0.6,
    top_p: 1,
    max_tokens: 1024,
    context_limit: 8192,
    roles: ['writer'],
    json_mode: true,
    reasoning_effort: 'auto',
    reasoning_protocol: 'auto',
    web_search: 'off',
    name: '协议测试',
  }
  try {
    await act(model, requests)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
const messages = [{ role: 'user' as const, content: '协议检查' }]
const packet = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] })
function send(res: ServerResponse, content: string) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const part = Buffer.from('data: ' + packet(content) + '\r\n\r\n')
  const place = part.indexOf(Buffer.from(content)) + 1
  res.write(part.subarray(0, place))
  res.write(part.subarray(place))
  res.end('data: [DONE]')
}
test('retries an HTTP 429, negotiates optional parameters and decodes UTF-8 across stream chunks', async () => {
  await fixture(
    (body, res, n) => {
      if (n === 1) {
        res.writeHead(429)
        res.end('稍后重试')
        return
      }
      if (body.stream_options) {
        res.writeHead(400)
        res.end('stream_options unsupported')
        return
      }
      send(res, '字与😀')
    },
    async (model, requests) => {
      let value = ''
      const result = await complete(model, messages, {
        onText: (s) => {
          value += s
        },
      })
      assert.equal(requests.length, 3)
      assert.equal(result.text, '字与😀')
      assert.equal(value, result.text)
    },
  )
})
test('an incomplete stream with a partial paragraph is never silently retried', async () => {
  await fixture(
    (_, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: ' + packet('保留的半句') + '\n\n')
    },
    async (model, requests) => {
      let result = ''
      await assert.rejects(
        complete(model, messages, {
          onText: (s) => {
            result += s
          },
        }),
        /提前结束/,
      )
      assert.equal(result, '保留的半句')
      assert.equal(requests.length, 1)
    },
  )
})
test('corrects an invalid structured response once, including a schema issue', async () => {
  await fixture(
    (_, res, n) => send(res, n === 1 ? '{"unexpected":3}' : '{"answer":"已校正"}'),
    async (model, requests) => {
      const result = await structured(model, '需要 answer', z.object({ answer: z.string() }))
      assert.equal(result.answer, '已校正')
      assert.equal(requests.length, 2)
      assert.match(JSON.stringify(requests[1].messages), /请修正/)
    },
  )
})
test('sanitizes an upstream error before forwarding it', async () => {
  let echoed = ''
  await fixture(
    (_, res) => {
      res.writeHead(401)
      res.end('Bearer ' + echoed + ' ' + echoed)
    },
    async (model, requests) => {
      echoed = model.api_key!
      await assert.rejects(
        complete(model, messages),
        (e) => e instanceof Error && e.message.includes('隐藏') && !e.message.includes(echoed),
      )
      assert.equal(requests.length, 1)
    },
  )
})
test('fallback to a non-streaming endpoint still returns one complete paragraph', async () => {
  await fixture(
    (body, res) => {
      if (body.stream) {
        res.writeHead(422)
        res.end('unsupported stream')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '一个段落。' }, finish_reason: 'stop' }] }))
    },
    async (model) => {
      const chunks: string[] = []
      await complete(model, messages, { onText: (t) => chunks.push(t) })
      assert.deepEqual(chunks, ['一个段落。'])
    },
  )
})

test('Windows transport preserves streaming JSON, refuses redirects and honors aborts', async () => {
  await fixture(
    (body, res, n) => {
      assert.equal(body.title, '退潮后，请签收')
      if (n === 1) return send(res, '收到')
      if (n === 2) {
        res.writeHead(307, { Location: '/other' })
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: {"choices":[]}\n\n')
    },
    async (model, requests) => {
      const open = (signal: AbortSignal) =>
        requestOnce(new URL(model.base_url + '/v1/chat/completions'), {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { Authorization: 'Bearer ' + model.api_key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '退潮后，请签收' }),
        })
      const reader = await open(AbortSignal.timeout(8000))
      assert.match(reader.headers.get('content-type')!, /text\/event-stream/)
      assert.equal(await reader.text(), 'data: ' + packet('收到') + '\r\n\r\ndata: [DONE]')
      await assert.rejects(open(AbortSignal.timeout(8000)), /307/)
      const stop = new AbortController()
      const partial = await open(stop.signal)
      const body = partial.text()
      stop.abort()
      await assert.rejects(body)
      assert.equal(requests.length, 3)
    },
  )
})
