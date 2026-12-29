import { useEffect, useState, useRef, type CSSProperties } from 'react'
import {
  studioVoices,
  studioNames,
  studioHosts,
  speechModels,
  imageModels,
  Speakers,
  Painters,
  Studios,
  type Studio,
  type StudioStatus,
  type Book,
} from '@weiwan/shared'
import { ZoomIn, Headphones, ImagePlus, WandSparkles, SlidersHorizontal, RotateCcw } from 'lucide-react'
import { Button, Modal, Notice, Field, Toggle, Loading } from './ui'
import { Choice } from './Choice'
import { KeyField } from './ModelTools'
import { request, post, put, del, msg, notify } from './api'
import { Album, CoverPreview, thumbnail, type Original } from './CoverPreview'
import { Cover } from './Cover'
import './studio.css'

export function voiceLabel(s: StudioStatus) {
  const voice = s.speech[s.speaker].voice
  return studioVoices[s.speaker].find(([id]) => id === voice)?.[1] || voice
}
type Tab = 'speaker' | 'painter'
export function StudioSetup({
  close,
  saved,
  initial = 'speaker',
}: {
  close: () => void
  saved?: (s: StudioStatus) => void
  initial?: Tab
}) {
  const [data, set] = useState<StudioStatus>(),
    [keys, change] = useState<Partial<Record<Studio, string>>>({}),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [tab, select] = useState<Tab>(initial)
  useEffect(() => {
    void request<StudioStatus>('/studio')
      .then(set)
      .catch((e) => warn(msg(e)))
  }, [])
  const speak = tab === 'speaker'
  const provider = data?.[tab]
  const voices = data ? studioVoices[data.speaker] : []
  const current = data?.speech[data.speaker]
  const [manual, customize] = useState(false)
  const custom = manual || !voices.some(([id]) => id === current?.voice)
  const invalid = !!current && !current.voice.trim()
  function updateVoice(changes: { voice?: string; model?: string }) {
    if (data) set({ ...data, speech: { ...data.speech, [data.speaker]: { ...current, ...changes } } })
  }
  async function save() {
    if (!data || busy) return
    wait(true)
    warn('')
    try {
      const value = await put<StudioStatus>('/studio', { ...data, keys })
      saved?.(value)
      close()
      notify('已保存听书与封面设置')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  const ready = (p: Studio) => (keys[p] === undefined ? data?.ready.includes(p) : !!keys[p])
  const options = speak ? Speakers.options : Painters.options
  return (
    <Modal
      title="听书与封面"
      plate={speak ? 'lamp' : 'books'}
      close={close}
      footer={
        <>
          {data && provider && data.ready.includes(provider) && (
            <Button
              className="quiet"
              disabled={busy}
              onClick={() => change({ ...keys, [provider]: keys[provider] === '' ? undefined : '' })}
            >
              {keys[provider] === '' ? '撤销清除' : '清除密钥'}
            </Button>
          )}
          <Button className="primary" busy={busy} disabled={!data || invalid} onClick={() => void save()}>
            保存设置
          </Button>
        </>
      }
    >
      <div className="stack studioSetup">
        <Notice text={error} />
        {!data && !error && <Loading />}
        {data && provider && current && (
          <>
            <div className="listenTabs studioTabs">
              {(['speaker', 'painter'] as const).map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
                  {t === 'speaker' ? <Headphones size={18} /> : <WandSparkles size={18} />}
                  {t === 'speaker' ? '听书' : '画封面'}
                  <small>{studioNames[data[t]]}</small>
                </button>
              ))}
            </div>
            <div className="stack smallGap">
              <h3 className="ribbon">{speak ? '朗读服务' : '绘图服务'}</h3>
              <Choice
                name={speak ? '听书厂商' : '绘图厂商'}
                value={provider}
                plate={speak ? 'lamp' : 'books'}
                items={options.map((value) => ({
                  value,
                  label: studioNames[value] + (value === 'minimax' ? ' 中国大陆' : ''),
                  note: studioHosts[value],
                  tag: ready(value) ? '已配置' : undefined,
                }))}
                pick={(v) => {
                  if (speak) {
                    const speaker = Speakers.parse(v)
                    const speech = invalid
                      ? { ...data.speech, [data.speaker]: { ...current, voice: voices[0][0] } }
                      : data.speech
                    set({ ...data, speaker, speech })
                    customize(false)
                  } else set({ ...data, painter: Painters.parse(v) })
                }}
              />
              <KeyField
                key={provider}
                label={studioNames[provider] + ' API Key'}
                value={keys[provider]}
                saved={ready(provider)}
                hint={
                  keys[provider] === ''
                    ? '待清除'
                    : data.speaker === data.painter
                      ? '听书与绘图共用'
                      : undefined
                }
                change={(k) => change({ ...keys, [provider]: k })}
              />
            </div>
            {speak ? (
              <div className="stack smallGap">
                <h3 className="ribbon">朗读声音</h3>
                <Choice
                  name="语音模型"
                  value={current.model}
                  pick={(model) => updateVoice({ model })}
                  items={speechModels[data.speaker].map((value) => ({
                    value,
                    label: value,
                    tag: value.endsWith('-hd') ? '高清' : value.endsWith('-turbo') ? '快速' : undefined,
                  }))}
                />
                <Choice
                  name="音色"
                  value={custom ? 'custom' : current.voice}
                  pick={(v) => {
                    customize(v === 'custom')
                    updateVoice({ voice: v === 'custom' ? '' : v })
                  }}
                  items={[
                    ...voices.map(([value, label]) => ({
                      value,
                      label,
                      note: value === label ? undefined : value,
                    })),
                    { value: 'custom', label: '自定义音色 ID' },
                  ]}
                />
                {custom && (
                  <Field label="音色 ID">
                    <input
                      placeholder={provider === 'fish' ? '填写 reference_id' : '填写平台提供的音色 ID'}
                      value={current.voice}
                      maxLength={256}
                      onChange={(e) => updateVoice({ voice: e.target.value })}
                    />
                  </Field>
                )}
              </div>
            ) : (
              <div className="stack smallGap">
                <h3 className="ribbon">绘图模型</h3>
                <Choice
                  name="绘图模型"
                  value={data.images[data.painter]}
                  pick={(v) => set({ ...data, images: { ...data.images, [data.painter]: v } })}
                  items={imageModels[data.painter].map((value) => ({ value, label: value }))}
                />
                {invalid && <p className="note">请先在「听书」里补全音色 ID。</p>}
              </div>
            )}
            <p className="note">
              密钥按平台加密保存在本机，不随书架导出。保存不计费。
              {speak ? '播放时分段发送正文，云端声音由 AI 合成。' : '生成时只发送画面描述，每次一张。'}
              调用可能计费。
            </p>
            {Object.keys(keys).some((k) => keys[k as Studio] === '') && (
              <p className="note">
                保存将清除{' '}
                {Studios.options
                  .filter((k) => keys[k] === '')
                  .map((k) => studioNames[k])
                  .join('、')}{' '}
                的密钥。
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
export function StudioEntry() {
  const [open, toggle] = useState(false)
  const [data, set] = useState<StudioStatus>()
  useEffect(() => {
    void request<StudioStatus>('/studio')
      .then(set)
      .catch(() => {})
  }, [])
  return (
    <>
      <button className="studioEntry" onClick={() => toggle(true)}>
        <Headphones />
        <span>
          听书与封面
          <small>
            {data
              ? '朗读 · ' + studioNames[data.speaker] + '　绘图 · ' + studioNames[data.painter]
              : '选择语音和绘图服务'}
          </small>
        </span>
        <SlidersHorizontal />
      </button>
      {open && <StudioSetup saved={set} close={() => toggle(false)} />}
    </>
  )
}
type CoverBook = Pick<Book, 'title' | 'id' | 'genre' | 'cover'>
function crop(image: HTMLImageElement, offset: number, title: string) {
  const c = document.createElement('canvas')
  const w = (c.width = 630),
    h = (c.height = 900)
  const ctx = c.getContext('2d')!
  const ratio = Math.max(w / image.naturalWidth, h / image.naturalHeight)
  const width = image.naturalWidth * ratio,
    height = image.naturalHeight * ratio
  ctx.fillStyle = '#fff8e9'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(image, ((w - width) * offset) / 100, ((h - height) * offset) / 100, width, height)
  if (title) {
    const g = ctx.createLinearGradient(0, 0, 0, h * 0.52)
    g.addColorStop(0, '#100d18cc')
    g.addColorStop(1, '#100d1800')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    ctx.font = 'bold 65px ' + getComputedStyle(document.documentElement).getPropertyValue('--serif')
    ctx.fillStyle = '#fff3d7'
    ctx.textAlign = 'center'
    const letters = Array.from(title.trim())
    const length = Math.ceil(letters.length / (letters.length > 9 ? 2 : 1))
    if (length)
      for (let i = 0; i < letters.length; i += length)
        ctx.fillText(letters.slice(i, i + length).join(''), w / 2, 144 + (88 * i) / length, 550)
    ctx.fillStyle = '#c04b35'
    ctx.fillRect(w / 2 - 30, letters.length > 9 ? 270 : 185, 60, 5)
  }
  for (const quality of [0.9, 0.78, 0.6]) {
    const src = c.toDataURL('image/jpeg', quality)
    if (src.length <= 900000) return src
  }
  throw Error('图片过大，请换一张简洁些的图')
}
export function CoverEditor({
  book,
  close,
  saved,
}: {
  book: CoverBook
  close: () => void
  saved: (cover: string | null) => void
}) {
  const file = useRef<HTMLInputElement>(null),
    ctrl = useRef<AbortController>()
  const [error, warn] = useState(''),
    [busy, wait] = useState(''),
    [setup, settings] = useState(false)
  const [config, configure] = useState<StudioStatus>()
  useEffect(() => {
    void request<StudioStatus>('/studio')
      .then(configure)
      .catch((e) => warn(msg(e)))
  }, [])
  const album = '/books/' + book.id + '/originals'
  const [items, list] = useState<Original[]>([])
  const [current, mark] = useState<string>()
  const [unsaved, flag] = useState(false)
  const [view, preview] = useState<'original' | 'proof' | 'saved'>()
  const [existing, keep] = useState<string>()
  const editor = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const abort = new AbortController()
    void request<Original[]>(album, 'GET', undefined, abort.signal)
      .then((rows) => {
        if (!abort.signal.aborted)
          list((prev) => [...prev, ...rows.filter((row) => !prev.some((x) => x.id === row.id))])
      })
      .catch((e) => {
        if (!abort.signal.aborted) warn(msg(e))
      })
    return () => abort.abort()
  }, [album])
  const painter = config ? studioNames[config.painter] : '云端'
  const [prompt, describe] = useState(
    '竖版小说封面插画，' +
      (book.genre || '文学') +
      '，主题为《' +
      book.title.slice(0, 90) +
      '》。暖色纸纹，朱红和深靛蓝套色版画，构图有叙事感，画面上方留白。不要文字、边框或水印。',
  )
  const [selected, pick] = useState<string | null | undefined>(undefined),
    [photo, load] = useState<HTMLImageElement>(),
    [offset, move] = useState(50),
    [print, stamp] = useState(false)
  useEffect(() => () => ctrl.current?.abort(), [])
  useEffect(() => {
    if (photo)
      try {
        pick(crop(photo, offset, print ? book.title : ''))
      } catch (e) {
        pick(undefined)
        warn(msg(e))
      }
  }, [photo, offset, print, book.title])
  async function useImage(src: string, title: boolean, item?: Original, unsaved = false) {
    const img = new Image()
    img.src = src
    try {
      await img.decode()
    } catch {
      throw Error('图片无法打开，请使用 JPG、PNG 或 WebP')
    }
    mark(item?.id)
    flag(unsaved)
    move(50)
    stamp(title)
    pick(undefined)
    load(img)
    if (title) preview('original')
    if (item && !item.thumb) {
      try {
        const thumb = thumbnail(img)
        list((prev) => prev.map((x) => (x.id === item.id ? { ...x, thumb } : x)))
        void put(album + '/' + item.id, { thumb }).catch(() => {})
      } catch {
        /* Thumbnails are optional. Keep the full image available. */
      }
    }
  }
  async function open(item?: Original) {
    warn('')
    if (!item && photo) {
      preview('proof')
      return
    }
    wait('读取')
    try {
      if (item) {
        if (current === item.id && photo) preview('original')
        else await useImage((await request<{ src: string }>(album + '/' + item.id)).src, true, item)
      } else {
        const { art } = await request<{ art: string | null }>('/books/' + book.id + '/cover')
        if (!art?.startsWith('data:image/jpeg;')) throw Error('书架封面已更改，请重新打开')
        keep(art)
        preview('saved')
      }
    } catch (e) {
      warn(msg(e))
    } finally {
      wait('')
    }
  }
  async function remove(id: string) {
    wait('删除')
    try {
      await del(album + '/' + id)
      list((prev) => prev.filter((x) => x.id !== id))
      if (current === id) choose(undefined)
    } catch (e) {
      warn(msg(e))
    } finally {
      wait('')
    }
  }
  function dismiss() {
    preview(undefined)
    editor.current?.closest('.dialogBody')?.scrollTo(0, 0)
  }
  async function upload(f: File) {
    wait('读取')
    warn('')
    try {
      if (f.size > 20 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(f.type))
        throw Error('请选择不超过 20 MB 的 JPG、PNG 或 WebP 图片')
      const src = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(Error('读取图片失败'))
        r.readAsDataURL(f)
      })
      await useImage(src, false)
    } catch (e) {
      warn(msg(e))
    } finally {
      wait('')
    }
  }
  async function paint() {
    if (!config?.ready.includes(config.painter)) {
      settings(true)
      return
    }
    const c = (ctrl.current = new AbortController())
    wait('绘图')
    warn('')
    try {
      const { src, item, unsaved } = await post<{ src: string; item?: Original; unsaved?: boolean }>(
        '/studio/illustrate',
        { prompt, revision: config.revision, bookId: book.id },
        c.signal,
      )
      if (!c.signal.aborted) {
        if (item) list((prev) => [item, ...prev.filter((x) => x.id !== item.id)])
        await useImage(src, true, item, unsaved)
      }
    } catch (e) {
      if (!c.signal.aborted) warn(msg(e))
    } finally {
      wait('')
    }
  }
  async function save() {
    if (selected === undefined) return
    wait('保存')
    warn('')
    try {
      const result = await put<{ cover: string | null }>('/books/' + book.id + '/cover', { art: selected })
      saved(result.cover)
      close()
      notify('已更新封面')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait('')
    }
  }
  function choose(v: string | null | undefined) {
    mark(undefined)
    flag(false)
    load(undefined)
    pick(v)
    warn('')
  }
  const sample = <Cover book={{ ...book, cover: selected === undefined ? book.cover : selected }} />
  const canView = !!photo || (selected === undefined && book.cover?.length === 36)
  return (
    <Modal
      title="更换封面"
      plate="books"
      close={close}
      footer={
        <>
          <Button disabled={!!busy} className="quiet" onClick={() => choose(null)}>
            <RotateCcw />
            恢复默认
          </Button>
          <Button
            className="primary"
            busy={busy === '保存'}
            disabled={selected === undefined || !!busy}
            onClick={() => void save()}
          >
            保存封面
          </Button>
        </>
      }
    >
      <div className="stack jacket" ref={editor}>
        <div className="jacketProof">
          {canView ? (
            <button className="artSample" disabled={!!busy} aria-label="放大封面" onClick={() => void open()}>
              {sample}
            </button>
          ) : (
            sample
          )}
          <div className="stack smallGap">
            <h3>{book.title}</h3>
            <input
              aria-label="本地封面图片"
              type="file"
              ref={file}
              hidden
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void upload(f)
                e.target.value = ''
              }}
            />
            {canView && (
              <Button disabled={!!busy} onClick={() => void open()}>
                <ZoomIn />
                预览与下载
              </Button>
            )}
            <Button disabled={!!busy} onClick={() => file.current?.click()}>
              <ImagePlus />
              从相册选图
            </Button>
            {photo ? (
              <>
                <div className="titleRow">
                  印上书名
                  <Toggle label="印上书名" checked={print} onChange={stamp} />
                </div>
                <input
                  aria-label="调整裁切位置"
                  type="range"
                  min="0"
                  max="100"
                  value={offset}
                  style={{ '--played': offset + '%' } as CSSProperties}
                  onChange={(e) => move(+e.target.value)}
                />
              </>
            ) : (
              <p className="note">仅保存在本机，随 JSON 备份迁移。</p>
            )}
          </div>
        </div>
        <Notice text={error} />
        {unsaved && <Notice text="本机未能保存原图，请先预览并下载。" />}
        <Album
          items={items}
          open={(item) => void open(item)}
          remove={(id) => void remove(id)}
          busy={!!busy}
        />
        <div className="jacketSwatches">
          {['远岸', '灯塔', '街巷', '日食', '山雪'].map((name, i) => (
            <button
              key={i}
              aria-label={name}
              disabled={!!busy}
              aria-pressed={String(i) === (selected === undefined ? book.cover : selected)}
              onClick={() => choose(String(i))}
            >
              <Cover book={{ title: '', genre: '', cover: String(i) }} />
              {name}
            </button>
          ))}
        </div>
        <details className="panel">
          <summary>
            <WandSparkles size={20} />用 {painter} 画封面
          </summary>
          <div className="stack smallGap">
            <Field label="画面描述">
              <textarea rows={4} maxLength={1200} value={prompt} onChange={(e) => describe(e.target.value)} />
            </Field>
            <p className="note">
              只发送上面的描述。每次{config?.ready.includes(config.painter) ? '生成一张' : '配置密钥'}
              ，可能计费。出图后自动预览，下载无需再次绘图。
            </p>
            <div className="row wrapRow">
              <Button disabled={!!busy} onClick={() => settings(true)}>
                绘图设置
              </Button>
              {busy === '绘图' ? (
                <Button onClick={() => ctrl.current?.abort()}>停止绘图</Button>
              ) : (
                <Button className="primary" disabled={!!busy || !prompt.trim()} onClick={() => void paint()}>
                  {config?.ready.includes(config.painter) ? '生成一张' : '配置密钥'}
                </Button>
              )}
            </div>
          </div>
        </details>
      </div>
      {view && (
        <CoverPreview
          title={book.title}
          initial={view}
          photo={photo}
          proof={view === 'saved' ? existing : selected?.startsWith('data:') ? selected : undefined}
          id={current}
          unsaved={unsaved}
          error={error}
          close={dismiss}
          apply={() => void save()}
          busy={!!busy}
          print={print}
          stamp={stamp}
          offset={offset}
          move={move}
        />
      )}
      {setup && (
        <StudioSetup
          initial="painter"
          saved={(s) => {
            configure(s)
            warn('')
          }}
          close={() => settings(false)}
        />
      )}
    </Modal>
  )
}
