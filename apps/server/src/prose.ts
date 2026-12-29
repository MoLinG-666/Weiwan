import { countWords, type Snapshot } from '@weiwan/shared'
import { complete, type Message } from './llm.js'
import type { Model } from './profiles.js'

function interval(left: number) {
  return left >= 5000 ? 2500 : left >= 2800 ? 2000 : 0
}
export function progressPrompt(target: number, written: number) {
  const left = Math.max(0, target - written)
  const step = interval(left)
  const size = (n: number) => n + ' 字（' + n / 1000 + ' 千字）'
  return (
    '【本章进度】全章目标 ' +
    size(target) +
    '，已写 ' +
    size(written) +
    '，还余约 ' +
    size(left) +
    '。标点计入，空白不计。' +
    (step
      ? '这一轮只推进约 ' + step + ' 字的情节，在完整句末自然停笔，留出后续情节，下一轮会接着写。'
      : left
        ? '这一轮完成本章，按剩余篇幅安排情节，接近目标时自然收尾，允许略有出入。'
        : '已达到目标，请用简短的结尾自然收束当前情节。') +
    '只输出新增正文，勿复述上文、添加分段提示或输出字数统计。'
  )
}

// A running completion cannot receive new messages. End intermediate streams
// only at a sentence boundary and rebuild the bounded context for the next turn.
// The final response always runs to completion, even beyond the target.
export async function writeProse(
  model: Model,
  initial: Snapshot,
  target: number,
  prefix: string,
  signal: AbortSignal,
  emit: (text: string) => void,
  rebuild: (content: string) => Snapshot,
) {
  let content = prefix,
    frame = initial
  let usage: Snapshot['usage']
  const checkpoints: NonNullable<Snapshot['checkpoints']> = []
  initial.checkpoints = checkpoints
  while (true) {
    signal.throwIfAborted()
    const written = countWords(content)
    const step = interval(target - written)
    const pause = new AbortController()
    let added = 0,
      high = ''
    function receive(chunk: string) {
      let piece = high + chunk
      high = ''
      if (/[\uD800-\uDBFF]$/.test(piece)) {
        high = piece.slice(-1)
        piece = piece.slice(0, -1)
      }
      if (!piece) return
      emit(piece)
      content += piece
      added += countWords(piece)
      if (
        step &&
        added >= step &&
        target - written - added > 500 &&
        !high &&
        /[。！？!?…\.][”’」』）"']*\s*$/u.test(piece)
      ) {
        pause.abort()
        throw pause.signal.reason
      }
    }
    try {
      const result = await complete(model, frame.messages as Message[], {
        signal: AbortSignal.any([signal, pause.signal]),
        onText: receive,
      })
      if (result.usage) {
        usage ??= {}
        for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens'] as const) {
          const amount = result.usage[key]
          if (typeof amount === 'number') usage[key] = (usage[key] || 0) + amount
        }
      }
    } catch (e) {
      signal.throwIfAborted()
      if (!pause.signal.aborted) throw e
    }
    signal.throwIfAborted()
    // Short replies can be intentional. Never spin on a brief ending or an
    // unresponsive writer. Continue only after a substantial intermediate turn.
    if (!step || added < step * 0.6 || target - written - added <= 500) break
    frame = rebuild(content)
    checkpoints.push({ written: written + added, target, input_estimate: frame.input_estimate })
  }
  return usage
}
