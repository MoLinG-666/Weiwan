import { z } from 'zod'

export const Speakers = z.enum(['minimax', 'international', 'silicon', 'openai', 'eleven', 'fish'])
export const Painters = z.enum(['minimax', 'international', 'ark', 'openai', 'gemini', 'compatible'])
export const Studios = z.enum([...Speakers.options, 'ark', 'gemini', 'compatible'])
export type Speaker = z.infer<typeof Speakers>
export type Painter = z.infer<typeof Painters>
export type Studio = z.infer<typeof Studios>
export const studioNames: Record<Studio, string> = {
  minimax: 'MiniMax',
  international: 'MiniMax 国际',
  silicon: '硅基流动',
  openai: 'OpenAI',
  eleven: 'ElevenLabs',
  fish: 'Fish Audio',
  ark: '火山方舟',
  gemini: 'Google Gemini',
  compatible: 'OpenAI 兼容',
}
export const studioHosts: Record<Exclude<Studio, 'compatible'>, string> = {
  minimax: 'api.minimax.cn',
  international: 'api.minimax.io',
  silicon: 'api.siliconflow.cn',
  openai: 'api.openai.com',
  eleven: 'api.elevenlabs.io',
  fish: 'api.fish.audio',
  ark: 'ark.cn-beijing.volces.com',
  gemini: 'generativelanguage.googleapis.com',
}
const mini = [
  'speech-2.8-turbo',
  'speech-2.8-hd',
  'speech-2.6-turbo',
  'speech-2.6-hd',
  'speech-02-turbo',
  'speech-02-hd',
] as const
export const speechModels = {
  minimax: mini,
  international: mini,
  silicon: ['FunAudioLLM/CosyVoice2-0.5B'],
  openai: ['gpt-realtime-2.1-mini'],
  eleven: ['eleven_multilingual_v2', 'eleven_flash_v2_5', 'eleven_turbo_v2_5'],
  fish: ['s3-pro', 's2.1-pro', 's2-pro'],
} as const
export const imageModels = {
  minimax: ['image-01'],
  international: ['image-01'],
  ark: [
    'doubao-seedream-5-0-flash-260915',
    'doubao-seedream-5-0-pro-260628',
    'doubao-seedream-5-5-261028',
    'doubao-seedream-4-0-260415',
  ],
  openai: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'],
  gemini: ['gemini-3.1-flash-image', 'gemini-3-pro-image', 'gemini-3.1-flash-lite-image'],
} as const
const miniVoices = [
  ['female-shaonv', '少女音'],
  ['female-yujie', '御姐音'],
  ['male-qn-jingying', '精英青年音'],
  ['male-qn-qingse', '青涩青年音'],
  ['male-qn-badao', '霸道青年音'],
  ['female-chengshu', '成熟女声'],
  ['female-tianmei', '甜美女声'],
]
export const studioVoices: Record<Speaker, string[][]> = {
  minimax: miniVoices,
  international: miniVoices,
  silicon: [
    ['alex', '沉稳男声'],
    ['benjamin', '低沉男声'],
    ['charles', '磁性男声'],
    ['david', '欢快男声'],
    ['anna', '沉稳女声'],
    ['bella', '热情女声'],
    ['claire', '温柔女声'],
    ['diana', '欢快女声'],
  ],
  openai: ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'].map(
    (id) => [id, id],
  ),
  eleven: [
    ['6WwXjDDEMyNmFG95zycZ', 'Eldrin'],
    ['OZ0L6eISlOejga3XjDFt', 'Talia'],
    ['ktkP7Nsj67dw2zcplQYt', 'Lawrence'],
  ],
  fish: [['auto', '自动选声']],
}
function speech(provider: Speaker) {
  return z
    .object({
      model: z.enum(speechModels[provider]).default(speechModels[provider][0]),
      voice: z.string().trim().min(1).max(256).default(studioVoices[provider][0][0]),
    })
    .default({})
}
export const imageSizes = ['default', '1024x1536', '1024x1792', '1024x1024', '1536x1024'] as const
export const imageRatios = ['2:3', '7:10', '3:4', '4:5', '9:16', '1:1', '5:4', '4:3', '3:2', '16:9', '21:9']
export function painterRatios(provider: Painter, model: string) {
  if (provider !== 'gemini') return imageRatios
  const ratios = imageRatios.filter((ratio) => ratio !== '7:10')
  return model === 'gemini-3.1-flash-image' ? [...ratios, '1:4', '4:1', '1:8', '8:1'] : ratios
}

export function ratioLabel(width: number, height: number) {
  let a = width,
    b = height
  while (b) [a, b] = [b, a % b]
  return width / a + ':' + height / a
}

type Frame =
  { error: string } | { ratio?: string; size?: string; width?: number; height?: number; error?: never }

// Ratios and explicit pixel sizes share the same resolver in the editor and the request handler.
export function resolveFrame(p: Painter, model: string, frame: string): Frame {
  if (frame === 'default') {
    if (p === 'compatible') return {}
    frame = '2:3'
  }
  const pair = /^([1-9]\d{0,3})([:x])([1-9]\d{0,3})$/.exec(frame)
  if (!pair) return { error: '宽和高请填 1 至 9999 的整数' }
  let width = Number(pair[1]),
    height = Number(pair[3])
  const pixels = pair[2] === 'x'
  const ratio = ratioLabel(width, height)
  if (p === 'gemini') {
    const supported = painterRatios(p, model).find((r) => {
      const [w, h] = r.split(':').map(Number)
      return width * h === height * w
    })
    return supported && !pixels ? { ratio: supported } : { error: '该模型只支持列表中的比例' }
  }
  const mini = p === 'minimax' || p === 'international'
  if (mini && !pixels && ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '7:3'].includes(ratio))
    return { ratio: ratio === '7:3' ? '21:9' : ratio }
  if (!pixels) {
    // Preserve the exact ratio when choosing a multiple of the provider's pixel grid.
    const [w, h] = ratio.split(':').map(Number)
    const step = mini || p === 'compatible' ? 8 : 16
    const target = mini ? 1048576 : p === 'ark' ? 1664 * 2496 : w === h ? 1048576 : 1024 * 1536
    const scale = Math.max(1, Math.round(Math.sqrt(target / (w * h)) / step)) * step
    width = w * scale
    height = h * scale
  }
  const small = Math.min(width, height),
    large = Math.max(width, height)
  const area = width * height
  if (mini) {
    if (small < 512 || large > 2048 || width % 8 || height % 8)
      return { error: 'MiniMax 宽高须为 512 至 2048 之间的 8 的倍数' }
    return { width, height }
  }
  if (
    p === 'openai' &&
    (width % 16 || height % 16 || large > 3840 || large > small * 3 || area < 655360 || area > 8294400)
  )
    return { error: '宽高须为 16 的倍数，长边最多 3840，比例不超过 3 倍，总像素 65.54 至 829.44 万' }
  if (p === 'ark' && (area < 3686400 || area > 16777216 || large > small * 16))
    return { error: '请调整火山方舟画幅，总像素需在 368.64 至 1677.72 万之间，长宽相差不超过 16 倍' }
  if (p === 'compatible' && (large > 8192 || area > 33554432))
    return { error: '长边最多 8192，总像素最多 3355 万' }
  return { size: width + 'x' + height, width, height }
}
export function imageEndpoint(value: string) {
  try {
    const raw = value.trim()
    if (!/^https?:\/\//i.test(raw) || /[?#\\\s]/.test(raw)) return
    const url = new URL(raw)
    if (url.username || url.password) return
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return
    const path = url.pathname.replace(/\/+$/, '')
    if (/\/(chat\/completions|responses|models)$/.test(path)) return
    url.pathname = path.endsWith('/images/generations') ? path : (path || '/v1') + '/images/generations'
    return url.href
  } catch {
    return
  }
}
function paint(provider: Exclude<Painter, 'compatible'>) {
  return z.enum(imageModels[provider]).default(imageModels[provider][0])
}
export const StudioConfig = z.object({
  speaker: Speakers.default('minimax'),
  painter: Painters.default('minimax'),
  imageBase: z
    .string()
    .trim()
    .max(1024)
    .refine((v) => !v || !!imageEndpoint(v), '请填写 HTTPS 绘图地址，不能包含账号、参数或片段')
    .default(''),
  imageSize: z.enum(imageSizes).default('default'),
  imageFrames: z.record(Painters, z.string().max(9)).default({}),
  imageBase64: z.boolean().default(false),
  speech: z
    .object({
      minimax: speech('minimax'),
      international: speech('international'),
      silicon: speech('silicon'),
      openai: speech('openai'),
      eleven: speech('eleven'),
      fish: speech('fish'),
    })
    .default({}),
  images: z
    .object({
      minimax: paint('minimax'),
      international: paint('international'),
      ark: paint('ark'),
      openai: paint('openai'),
      gemini: paint('gemini'),
      compatible: z.string().trim().max(256).default(''),
    })
    .default({}),
})
export type StudioConfig = z.infer<typeof StudioConfig>
export function savedFrame(s: StudioConfig) {
  return s.imageFrames[s.painter] ?? (s.painter === 'compatible' ? s.imageSize : '2:3')
}
export type StudioStatus = StudioConfig & { ready: Studio[]; revision: string }
