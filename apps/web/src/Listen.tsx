import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDown,
  Headphones,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  X,
  LoaderCircle,
} from 'lucide-react'
import { studioNames, type StudioStatus } from '@weiwan/shared'
import { Cover } from './Cover'
import { StudioSetup, voiceLabel } from './Studio'
import { Button, IconBtn, Modal, Notice, Toggle } from './ui'
import { post, request, msg } from './api'
import type { ReaderState } from './reading'

function segments(text: string) {
  const parts: string[] = []
  let buf = ''
  for (const ch of text.trim()) {
    buf += ch
    if (buf.length >= 360 || (buf.length >= 180 && /[。！？…\n!?]/.test(ch))) {
      if (buf.trim()) parts.push(buf.trim())
      buf = ''
    }
  }
  if (buf.trim()) parts.push(buf.trim())
  return parts
}
type State = 'idle' | 'waiting' | 'playing' | 'paused'
export function Listen({
  reader: r,
  open,
  show,
  close,
}: {
  reader: ReaderState
  open: boolean
  show: () => void
  close: () => void
}) {
  const c = r.chapter!,
    book = r.work!.book
  const parts = useMemo(() => segments(c.content), [c.content])
  const token = 'listen.' + c.id + '.' + c.revision
  const [pos, move] = useState(0),
    [mode, select] = useState<'local' | 'cloud'>('cloud'),
    [state, status] = useState<State>('idle')
  const [config, set] = useState<StudioStatus>(),
    [edit, setup] = useState(false),
    [error, warn] = useState(''),
    [rate, speed] = useState(1),
    [continuous, chain] = useState(false)
  const cache = useRef(new Map<number, Blob>()),
    ctrl = useRef<AbortController>(),
    audio = useRef<HTMLAudioElement>(),
    serial = useRef(0)
  const talking = useRef(false),
    next = useRef(''),
    current = useRef({ play, continuous, r }),
    pace = useRef(rate)
  current.current = { play, continuous, r }
  const system =
    typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined'
  const active = state === 'waiting' || state === 'playing'
  const label =
    state === 'waiting'
      ? '停止合成'
      : state === 'playing'
        ? '暂停'
        : state === 'paused'
          ? '继续播放'
          : '开始听书'
  const name = config ? studioNames[config.speaker] : '云端朗读'
  const ready = config?.ready.includes(config.speaker)
  const voice = mode === 'local' ? '系统朗读' : config && ready ? voiceLabel(config) : name
  function remember(i: number) {
    move(i)
    try {
      localStorage.setItem(token, String(i))
    } catch {
      /* private browsing */
    }
  }
  function stop() {
    serial.current++
    next.current = ''
    ctrl.current?.abort()
    if (audio.current) {
      const a = audio.current
      a.onended = null
      a.onerror = null
      a.pause()
      URL.revokeObjectURL(a.src)
      a.removeAttribute('src')
      audio.current = undefined
    }
    if (talking.current) {
      talking.current = false
      window.speechSynthesis.cancel()
    }
    status('idle')
  }
  useEffect(() => {
    const advance = next.current === c.id
    stop()
    cache.current.clear()
    warn('')
    let i = 0
    try {
      i = Number(localStorage.getItem(token))
    } catch {
      /* unavailable */
    }
    move(!advance && Number.isInteger(i) && i >= 0 && i < parts.length ? i : 0)
    if (advance) void current.current.play(0)
    // A chapter change cancels any user-initiated jump. Only onended marks an auto-advance.
  }, [token, c.content])
  useEffect(() => {
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [])
  useEffect(() => {
    if (!open || state !== 'idle') return
    const control = new AbortController()
    void request<StudioStatus>('/studio', 'GET', undefined, control.signal)
      .then((s) => {
        if (control.signal.aborted) return
        if (config?.revision !== s.revision) cache.current.clear()
        set(s)
        if (!s.ready.includes(s.speaker) && system) select('local')
      })
      .catch((e) => {
        if (!control.signal.aborted) warn(msg(e))
      })
    return () => control.abort()
  }, [open])
  async function play(i: number) {
    stop()
    if (!parts[i]) return
    const turn = serial.current
    remember(i)
    warn('')
    function failure(e: unknown) {
      if (turn !== serial.current) return
      stop()
      warn(msg(e))
      show()
    }
    function finish() {
      if (turn !== serial.current) return
      if (i + 1 < parts.length) {
        void current.current.play(i + 1)
        return
      }
      stop()
      remember(0)
      const { continuous, r } = current.current
      const following = r.work?.chapters.find(
        (v) => v.chapter_index === c.chapter_index + 1 && v.status === 'completed',
      )
      if (continuous && following) {
        next.current = following.id
        void r.jump(following.id)
      }
    }
    try {
      if (mode === 'local') {
        if (!system) throw Error('此设备不支持系统朗读，请使用云端朗读。')
        const speech = new SpeechSynthesisUtterance(parts[i])
        speech.lang = 'zh-CN'
        speech.rate = pace.current
        speech.onend = finish
        speech.onerror = () => failure(Error('系统朗读不可用，请检查中文语音包或切换云端朗读。'))
        talking.current = true
        status('playing')
        window.speechSynthesis.resume()
        window.speechSynthesis.speak(speech)
        return
      }
      if (!config || !ready) {
        setup(true)
        return
      }
      status('waiting')
      let blob = cache.current.get(i)
      if (!blob) {
        const controller = (ctrl.current = new AbortController())
        const { mp3, wav } = await post<{ mp3?: string; wav?: string }>(
          '/studio/speak',
          { text: parts[i], revision: config.revision },
          controller.signal,
        )
        if (turn !== serial.current) return
        const binary = atob(wav || mp3 || '')
        const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
        blob = new Blob([bytes], { type: wav ? 'audio/wav' : 'audio/mpeg' })
        cache.current.set(i, blob)
        if (cache.current.size > 12) cache.current.delete(cache.current.keys().next().value!)
      }
      const a = (audio.current = new Audio(URL.createObjectURL(blob)))
      a.playbackRate = pace.current
      a.onended = finish
      a.onerror = () => failure(Error('无法播放这段音频，请检查语音模型或音频格式。'))
      await a.play()
      if (turn === serial.current) status('playing')
    } catch (e) {
      failure(e)
    }
  }
  function toggle() {
    if (state === 'waiting') {
      stop()
      return
    }
    if (state === 'idle') {
      void play(pos)
      return
    }
    if (state === 'playing') {
      if (audio.current) audio.current.pause()
      else window.speechSynthesis.pause()
      status('paused')
    } else {
      if (audio.current)
        void audio.current.play().catch(() => {
          stop()
          warn('播放失败，请重试。')
        })
      else window.speechSynthesis.resume()
      status('playing')
    }
  }
  function seek(i: number) {
    if (active && state !== 'waiting') void play(i)
    else {
      stop()
      remember(i)
    }
  }
  function adjust(v: number) {
    pace.current = v
    speed(v)
    if (audio.current) audio.current.playbackRate = v
    if (talking.current && state === 'playing') void play(pos)
  }
  const control = (
    <button className="listenPlay" aria-label={label} onClick={toggle} disabled={!parts.length}>
      {state === 'waiting' ? (
        <Square />
      ) : active ? (
        <Pause fill="currentColor" />
      ) : (
        <Play fill="currentColor" />
      )}
    </button>
  )
  if (!open)
    return state === 'idle' ? null : (
      <div className="miniPlayer">
        {control}
        <button onClick={show}>
          <b>第 {c.chapter_index} 章</b> · {pos + 1}/{parts.length} 段
        </button>
        <IconBtn label="停止听书" onClick={stop}>
          <X />
        </IconBtn>
      </div>
    )
  return (
    <Modal
      title="听书"
      plate="lamp"
      close={() => {
        stop()
        close()
      }}
      footer={
        <>
          <Button
            className="quiet"
            onClick={() => {
              stop()
              setup(true)
            }}
          >
            <SlidersHorizontal />
            音色与密钥
          </Button>
          <Button onClick={close}>
            <ChevronDown />
            收起
          </Button>
        </>
      }
    >
      <div className="stack listening">
        <div className="listenHead">
          <Cover book={book} />
          <div>
            <span className="note">
              {book.title} · 第 {c.chapter_index} 章
            </span>
            <h3>{c.title}</h3>
            <p>
              <Headphones size={16} /> {voice} · {rate}×
            </p>
          </div>
        </div>
        <div className="listenTabs">
          {(['cloud', 'local'] as const).map((v) => (
            <button
              key={v}
              aria-pressed={mode === v}
              disabled={v === 'local' && !system}
              onClick={() => {
                if (mode !== v) {
                  stop()
                  select(v)
                  warn('')
                }
              }}
            >
              {v === 'cloud' ? name : '系统朗读'}
            </button>
          ))}
        </div>
        <Notice text={error} />
        <div className="narrationPreview" key={pos}>
          {parts[pos]}
        </div>
        <div className="listenProgress">
          <input
            aria-label="听书段落"
            type="range"
            min="1"
            max={Math.max(1, parts.length)}
            value={pos + 1}
            style={{ '--played': (pos / Math.max(1, parts.length - 1)) * 100 + '%' } as CSSProperties}
            disabled={parts.length < 2}
            onChange={(e) => {
              stop()
              remember(+e.target.value - 1)
            }}
          />
          <div className="titleRow note">
            <span>
              第 {pos + 1} / {parts.length} 段
            </span>
            <span role="status">
              {state === 'waiting' ? (
                <>
                  <LoaderCircle className="animate-spin" size={15} /> 正在合成
                </>
              ) : state === 'playing' ? (
                '正在朗读'
              ) : state === 'paused' ? (
                '已暂停'
              ) : pos ? (
                '从此段续听'
              ) : (
                '从章首开始'
              )}
            </span>
          </div>
        </div>
        <div className="listenControls">
          <IconBtn label="上一段" disabled={!pos} onClick={() => seek(pos - 1)}>
            <SkipBack />
          </IconBtn>
          {control}
          <IconBtn label="下一段" disabled={pos + 1 >= parts.length} onClick={() => seek(pos + 1)}>
            <SkipForward />
          </IconBtn>
        </div>
        <div className="listenRates">
          {[0.8, 1, 1.25, 1.5, 2].map((v) => (
            <button key={v} aria-pressed={v === rate} onClick={() => adjust(v)}>
              {v}×
            </button>
          ))}
        </div>
        <div className="titleRow">
          自动连播已写章节
          <Toggle label="自动连播已写章节" checked={continuous} onChange={chain} />
        </div>
        <p className="note">
          {mode === 'cloud'
            ? ready
              ? '播放会分段发送正文至 ' + name + '，由 AI 合成，可能计费。关闭面板会停止朗读，收起可继续听。'
              : '请先设置 ' + name + ' 密钥。播放时按段合成，可能计费。'
            : '使用设备语音，部分系统需要中文语音包。切换倍速会从当前段开头朗读。'}
        </p>
      </div>
      {edit && (
        <StudioSetup
          close={() => setup(false)}
          saved={(s) => {
            stop()
            set(s)
            cache.current.clear()
            select('cloud')
            warn('')
          }}
        />
      )}
    </Modal>
  )
}
