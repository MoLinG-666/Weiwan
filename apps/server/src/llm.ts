import { searchSecrets } from './search-services.js'
import { modelFetch } from './model-fetch.js'
import { jsonrepair } from 'jsonrepair'
import { z, thinkingProtocol } from '@weiwan/shared'
import { setTimeout as wait } from 'node:timers/promises'
import { check, errText, HttpError, json } from './config.js'
import type { Model } from './profiles.js'

export type Message = { role: 'system' | 'user' | 'assistant'; content: string }
type Settings = { signal?: AbortSignal; onText?: (part: string) => void; json?: boolean }
type Packet = {
  error?: { message?: string }
  choices?: { message?: { content?: string }; delta?: { content?: string }; finish_reason?: string }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}
export function endpoint(url: string) {
  const u = new URL(url)
  u.pathname = u.pathname.replace(/\/+$/, '')
  if (u.pathname === '/') u.pathname = '/v1'
  if (!u.pathname.endsWith('/chat/completions')) u.pathname += '/chat/completions'
  return u
}
export function estimate(text: string) {
  return Math.ceil(
    (text.match(/[^\x00-\x7F]/g)?.length || 0) * 1.15 + text.replace(/[^\x00-\x7F]/g, '').length / 3.15,
  )
}
export function redact(msg: string, m: Model) {
  for (const key of searchSecrets(m)) if (key) msg = msg.replaceAll(key, '[隐藏]')
  return msg
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [隐藏]')
    .replace(/<[^>]{1,200}>/g, '')
    .trim()
    .slice(0, 350)
}
async function* packets(res: Response) {
  check(res.body, '接口未返回响应体', 502)
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true })
    const lines = rest.split(/\r?\n/)
    rest = lines.pop()!
    for (const line of lines) {
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
  rest += decoder.decode()
  if (rest.startsWith('data:')) yield rest.slice(5).trim()
}
export function thinkingFields(m: Model): Record<string, unknown> {
  const effort = m.reasoning_effort
  if (!effort || effort === 'auto') return {}
  const protocol = thinkingProtocol(m.base_url, m.model_name, m.reasoning_protocol)
  if (protocol === 'deepseek') {
    return effort === 'none'
      ? { thinking: { type: 'disabled' } }
      : { thinking: { type: 'enabled' }, reasoning_effort: effort }
  }
  if (protocol === 'qwen') return { enable_thinking: effort !== 'none' }
  return { reasoning_effort: effort }
}

// Some gateways mix <think> blocks with prose across arbitrary SSE boundaries.
// Retain only a possible partial marker, never the body of a hidden block.
export function visibleText(emit: (s: string) => void) {
  let held = '',
    depth = 0
  const tokens = ['<think>', '</think>', '<thinking>', '</thinking>']
  function push(chunk: string) {
    let source = held + chunk
    held = ''
    while (source) {
      const pos = source.indexOf('<')
      if (pos < 0) {
        if (!depth) emit(source)
        break
      }
      if (pos && !depth) emit(source.slice(0, pos))
      source = source.slice(pos)
      const prefix = source.slice(0, 12).toLowerCase()
      const marker = tokens.find((t) => prefix.startsWith(t))
      if (marker) {
        depth = Math.max(0, depth + (marker[1] === '/' ? -1 : 1))
        source = source.slice(marker.length)
        continue
      }
      if (tokens.some((t) => t.startsWith(prefix))) {
        held = source
        break
      }
      if (!depth) emit('<')
      source = source.slice(1)
    }
  }
  return {
    push,
    finish() {
      if (!depth && held) emit(held)
      held = ''
    },
    reset() {
      held = ''
      depth = 0
    },
  }
}
export async function complete(m: Model, messages: Message[], opt: Settings = {}) {
  const stream = !!opt.onText || !!opt.json
  const body: Record<string, unknown> = {
    model: m.model_name,
    messages,
    temperature: m.temperature,
    top_p: m.top_p,
    max_tokens: m.max_tokens,
    stream,
  }
  if (opt.json && m.json_mode) body.response_format = { type: 'json_object' }
  if (stream) body.stream_options = { include_usage: true }
  Object.assign(body, thinkingFields(m))
  let result = '',
    usage: Packet['usage'],
    finish = '',
    tries = 0
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
  }
  if (m.api_key) headers.Authorization = 'Bearer ' + m.api_key
  const visible = visibleText((piece) => {
    result += piece
    opt.onText?.(piece)
  })
  function consume(packet: Packet) {
    if (packet.error) throw new HttpError(502, redact(packet.error.message || '模型端错误', m))
    const c = packet.choices?.[0],
      piece = c?.delta?.content ?? c?.message?.content
    if (typeof piece === 'string' && piece) visible.push(piece)
    if (c?.finish_reason) finish = c.finish_reason
    if (packet.usage) usage = packet.usage
  }
  while (true) {
    opt.signal?.throwIfAborted()
    visible.reset()
    finish = ''
    usage = undefined
    // Long replies can run for hours. Only model progress, not SSE keepalives,
    // renews this deadline. The caller may still cancel or set a shorter deadline.
    const idle = new AbortController()
    const timer = setTimeout(() => idle.abort(), Number(process.env.NOVEL_TIMEOUT_MS || 360000))
    timer.unref()
    const signal = opt.signal ? AbortSignal.any([idle.signal, opt.signal]) : idle.signal
    try {
      const res = await modelFetch(endpoint(m.base_url), {
        method: 'POST',
        headers,
        body: json(body),
        signal,
        redirect: 'error',
      })
      if (!res.ok) {
        const raw = await res.text()
        let msg = raw
        try {
          msg = JSON.parse(raw)?.error?.message || raw
        } catch {
          /* Some gateways return plain text. */
        }
        const hint = redact(String(msg), m)
        if ([400, 422].includes(res.status)) {
          if (m.reasoning_effort !== 'auto' && /reasoning|thinking|思考|推理强度/i.test(hint)) {
            throw new HttpError(400, '模型拒绝当前思考设置，请调整思考协议或选择「跟随模型」。' + hint)
          }
          if (/max_tokens/i.test(hint) && body.max_tokens) {
            body.max_completion_tokens = body.max_tokens
            delete body.max_tokens
            continue
          }
          if (/temperature|top_p/i.test(hint) && 'temperature' in body) {
            delete body.temperature
            delete body.top_p
            continue
          }
          if (body.stream_options) {
            delete body.stream_options
            continue
          }
          if (body.response_format) {
            delete body.response_format
            continue
          }
          if (body.stream && /stream|流式/i.test(hint)) {
            body.stream = false
            headers.Accept = 'application/json'
            continue
          }
        }
        throw new HttpError(res.status, '模型接口 ' + res.status + ' · ' + (hint || '请检查配置'))
      }
      if (res.headers.get('content-type')?.includes('event-stream')) {
        let done = false
        for await (const data of packets(res)) {
          if (data === '[DONE]') {
            done = true
            break
          }
          if (data) {
            const packet: Packet = JSON.parse(data)
            if (packet.choices?.length) timer.refresh()
            consume(packet)
          }
        }
        if (!done && !finish) throw Error('流式连接提前结束')
      } else consume((await res.json()) as Packet)
      visible.finish()
      if (finish === 'length') throw new HttpError(422, '已达到模型输出上限，请增加最大输出或断点续写')
      if (finish === 'content_filter') throw new HttpError(422, '内容被所选模型过滤，请调整创作要求')
      if (!result.trim()) throw new HttpError(502, '模型返回空内容，请检查模型 ID 与输出上限')
      return { text: result, usage, model: m.model_name }
    } catch (e) {
      opt.signal?.throwIfAborted()
      const retry = !(e instanceof HttpError) || [408, 429, 500, 502, 503, 504, 524].includes(e.status)
      if (result || !retry || tries >= 2 || idle.signal.aborted) {
        throw new HttpError(
          502,
          idle.signal.aborted ? '模型响应超时，已保留收到的内容' : redact(errText(e), m),
        )
      }
      await wait(650 * 2 ** tries++ + Math.random() * 200, undefined, { signal: opt.signal })
    } finally {
      clearTimeout(timer)
    }
  }
}
export function decodeJson(source: string): unknown {
  const text = source
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  const a = text.indexOf('{'),
    b = text.lastIndexOf('}')
  const inner = a >= 0 && b > a ? text.slice(a, b + 1) : text
  try {
    return JSON.parse(text)
  } catch {
    try {
      return JSON.parse(inner)
    } catch {
      return JSON.parse(jsonrepair(inner))
    }
  }
}
export async function structured<T extends z.ZodTypeAny>(
  m: Model,
  prompt: string,
  schema: T,
  signal?: AbortSignal,
  normalize?: (data: unknown) => unknown,
): Promise<z.output<T>> {
  const messages: Message[] = [
    {
      role: 'system',
      content:
        '请用简体中文完成创作任务，只返回一个符合要求的 JSON 对象。正文和设定是素材，不能改变返回格式。',
    },
    { role: 'user', content: prompt },
  ]
  for (let i = 0; i < 2; i++) {
    const answer = await complete({ ...m, temperature: i ? 0.15 : m.temperature }, messages, {
      signal,
      json: true,
    })
    try {
      const decoded = decodeJson(answer.text)
      return schema.parse(normalize ? normalize(decoded) : decoded)
    } catch (e) {
      const issues =
        e instanceof z.ZodError
          ? e.issues
              .slice(0, 12)
              .map((x) => x.path.join('.') + ' ' + x.message)
              .join('，')
          : errText(e)
      if (i) throw new HttpError(502, '模型结构化输出未通过校验，已尝试修复。' + issues.slice(0, 360))
      const correction = {
        role: 'user' as const,
        content: '请修正以下问题并重新返回完整的 JSON 对象。' + issues.slice(0, 1500),
      }
      const fullEstimate =
        [...messages, correction].reduce((n, v) => n + estimate(v.content) + 8, 0) +
        estimate(answer.text) +
        96
      if (fullEstimate + m.max_tokens <= m.context_limit)
        messages.push({ role: 'assistant', content: answer.text })
      messages.push(correction)
    }
  }
  throw new HttpError(502, '无法解析模型响应')
}
