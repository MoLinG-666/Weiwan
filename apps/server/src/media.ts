import { realtime } from './realtime.js'
import { studioHosts, studioNames, type StudioStatus, type Studio } from '@weiwan/shared'
import { check, HttpError } from './config.js'
import { modelFetch } from './model-fetch.js'

type Call = {
  path: string
  body: object
  format: 'audio' | 'hex' | 'base64' | 'inline' | 'miniImage'
  headers?: Record<string, string>
}
function speech(s: StudioStatus, text: string): Call {
  const p = s.speaker
  const { model, voice } = s.speech[p]
  switch (p) {
    case 'minimax':
    case 'international':
      return {
        path: '/v1/t2a_v2',
        format: 'hex',
        body: {
          model,
          text,
          stream: false,
          output_format: 'hex',
          voice_setting: { voice_id: voice, speed: 1, vol: 1, pitch: 0 },
          audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        },
      }
    case 'openai':
      throw new Error('Realtime uses a WebSocket')
    case 'silicon':
      return {
        path: '/v1/audio/speech',
        format: 'audio',
        body: {
          model,
          input: text,
          voice: !voice.includes(':') ? model + ':' + voice : voice,
          response_format: 'mp3',
        },
      }
    case 'eleven':
      check(/^[a-zA-Z0-9_-]+$/.test(voice), '请核对 ElevenLabs 音色 ID')
      return {
        path: '/v1/text-to-speech/' + voice + '?output_format=mp3_44100_128',
        format: 'audio',
        body: { text, model_id: model },
      }
    case 'fish':
      return {
        path: '/v1/tts',
        format: 'audio',
        headers: { model },
        body: { text, format: 'mp3', ...(voice === 'auto' ? {} : { reference_id: voice }) },
      }
  }
}
function image(s: StudioStatus, prompt: string): Call {
  const p = s.painter
  const model = s.images[p]
  switch (p) {
    case 'minimax':
    case 'international':
      return {
        path: '/v1/image_generation',
        format: 'miniImage',
        body: { model, prompt, aspect_ratio: '2:3', response_format: 'base64', n: 1 },
      }
    case 'openai':
      return {
        path: '/v1/images/generations',
        format: 'base64',
        body: { model, prompt, n: 1, size: '1024x1536', quality: 'medium', output_format: 'jpeg' },
      }
    case 'ark':
      return {
        path: '/api/v3/images/generations',
        format: 'base64',
        body: {
          model,
          prompt,
          size: '1664x2496',
          response_format: 'b64_json',
        },
      }
    case 'gemini':
      return {
        path: '/v1beta/models/' + model + ':generateContent',
        format: 'inline',
        body: {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '2:3' } },
        },
      }
  }
}
function auth(provider: Studio, key: string): Record<string, string> {
  if (provider === 'gemini') return { 'x-goog-api-key': key }
  if (provider === 'eleven') return { 'xi-api-key': key }
  return { Authorization: 'Bearer ' + key }
}
async function read(response: Response, limit: number) {
  const reader = response.body?.getReader()
  check(reader, '服务没有返回内容', 502)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    check(Number(response.headers.get('content-length')) <= limit, '服务返回文件过大', 502)
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      check(size <= limit, '服务返回文件过大', 502)
      chunks.push(part.value)
    }
    return Buffer.concat(chunks, size)
  } finally {
    await reader.cancel().catch(() => {})
  }
}
type InlinePart = { inlineData?: { data?: string }; thought?: boolean }
function decode(format: Call['format'], bytes: Buffer, name: string) {
  if (format === 'audio') {
    check(
      bytes.length >= 3 &&
        (bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224)),
      name + ' 未返回 MP3，请核对模型与音色',
      502,
    )
    return { mp3: bytes.toString('base64') }
  }
  const result = JSON.parse(bytes.toString('utf8'))
  if (format === 'miniImage' || format === 'hex') {
    const code = result?.base_resp?.status_code
    check(
      code === 0,
      name +
        ' · ' +
        (code === 1008
          ? '账户余额不足'
          : code === 1004 || code === 2049
            ? '密钥或服务区不匹配'
            : '生成失败，请核对模型和参数'),
      502,
    )
  }
  if (format === 'hex') {
    const hex = result.data?.audio
    check(
      typeof hex === 'string' &&
        hex.length > 0 &&
        hex.length <= 32_000_000 &&
        hex.length % 2 === 0 &&
        /^[a-f0-9]+$/i.test(hex),
      '未收到有效的语音，请检查音色和模型',
      502,
    )
    return { mp3: Buffer.from(hex, 'hex').toString('base64') }
  }
  const src: unknown =
    format === 'miniImage'
      ? result.data?.image_base64?.[0]
      : format === 'inline'
        ? result.candidates?.[0]?.content?.parts?.find(
            (part: InlinePart) => !part.thought && part.inlineData?.data,
          )?.inlineData.data
        : result.data?.[0]?.b64_json
  check(
    typeof src === 'string' && src.length <= 24_000_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(src),
    name + ' 未返回可用图片，请调整描述或检查权限',
    502,
  )
  const mime = src.startsWith('iVBOR')
    ? 'png'
    : src.startsWith('UklGR')
      ? 'webp'
      : src.startsWith('/9j/')
        ? 'jpeg'
        : null
  check(mime, '不支持的封面格式', 502)
  return { src: 'data:image/' + mime + ';base64,' + src }
}
export async function generateMedia(
  s: StudioStatus,
  kind: 'speaker' | 'painter',
  input: string,
  key: string,
  signal: AbortSignal,
) {
  const provider = s[kind]
  const name = studioNames[provider]
  check(key, '请先填写 ' + name + ' API Key')
  const timeout = AbortSignal.timeout(150000)
  const abort = AbortSignal.any([signal, timeout])
  try {
    if (kind === 'speaker' && provider === 'openai') return await realtime(s.speech.openai, input, key, abort)
    const call = kind === 'speaker' ? speech(s, input) : image(s, input)
    const response = await modelFetch(new URL('https://' + studioHosts[provider] + call.path), {
      method: 'POST',
      headers: { ...auth(provider, key), ...call.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(call.body),
      redirect: 'error',
      signal: abort,
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      const status = response.status
      if (status === 401 || status === 403)
        throw new HttpError(400, '请核对 ' + name + ' 密钥、服务区与接口权限')
      if (status === 429) throw new HttpError(429, name + ' 请求受限，请核对额度或稍后重试')
      throw new HttpError(
        502,
        name +
          ' 返回 ' +
          status +
          '，请核对' +
          (kind === 'speaker' ? '音色 ID 和语音模型' : '画面描述和绘图模型') +
          '及账户权限',
      )
    }
    const bytes = await read(
      response,
      call.format === 'audio' ? 16_000_000 : kind === 'speaker' ? 33_000_000 : 25_000_000,
    )
    return decode(call.format, bytes, name)
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(
      502,
      timeout.aborted ? '生成超时，未自动重试' : name + ' 连接失败或返回格式异常，请检查网络与服务设置',
    )
  }
}
