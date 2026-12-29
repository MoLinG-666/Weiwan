import { useState, useRef, type CSSProperties } from 'react'
import { Download, ZoomIn, ZoomOut, Trash2, Image as Picture } from 'lucide-react'
import { Ask, Button, IconBtn, Modal, Notice, Toggle } from './ui'
import { date, msg, post } from './api'

export type Original = { id: string; created: string; mime: string; thumb?: string }
export function thumbnail(img: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  const scale = 144 / Math.max(img.naturalWidth, img.naturalHeight)
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.75)
}

async function downloadImage(src: string, title: string, kind: string, id?: string) {
  const type = src.slice(5, src.indexOf(';'))
  const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6)
  const stem = Array.from(title.trim())
    .slice(0, 42)
    .join('')
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
  const name = (stem || '未完') + '-' + kind + (id ? '-' + id.slice(0, 8) : '') + '.' + ext
  const files = (window as Window & { WeiwanFiles?: { save: (path: string, name: string) => void } })
    .WeiwanFiles
  if (files) {
    const { path } = await post<{ path: string }>('/studio/download', { src })
    files.save(path, name)
    return
  }
  const bytes = atob(src.slice(src.indexOf(',') + 1))
  const data = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i)
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([data], { type }))
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function Album({
  items,
  open,
  remove,
  busy,
}: {
  items: Original[]
  open: (item: Original) => void
  remove: (id: string) => void
  busy: boolean
}) {
  const [target, choose] = useState<Original>()
  if (!items.length) return null
  return (
    <section className="stack smallGap artAlbum">
      <h3>
        生成记录 <span>· {items.length} 张</span>
      </h3>
      <div className="artRail">
        {items.map((item, i) => (
          <div key={item.id}>
            <button
              className="artTile"
              disabled={busy}
              aria-label={'查看原图 ' + (items.length - i)}
              onClick={() => open(item)}
            >
              {item.thumb ? <img src={item.thumb} alt="" /> : <Picture />}
              <span>{date(item.created)}</span>
            </button>
            <IconBtn label={'删除原图 ' + (items.length - i)} disabled={busy} onClick={() => choose(item)}>
              <Trash2 size={17} />
            </IconBtn>
          </div>
        ))}
      </div>
      <p className="note">原图只留在这台设备，删书时一并删除。JSON 备份只带走已保存的封面。</p>
      {target && (
        <Ask
          title="删除这张原图？"
          close={() => choose(undefined)}
          accept={() => {
            remove(target.id)
            choose(undefined)
          }}
        >
          {date(target.created)} 生成的原图将从本机永久删除。已保存的书架封面不受影响。
        </Ask>
      )}
    </section>
  )
}

export function CoverPreview({
  title,
  photo,
  proof,
  initial,
  unsaved,
  id,
  close,
  apply,
  busy,
  error,
  print,
  stamp,
  offset,
  move,
}: {
  title: string
  photo?: HTMLImageElement
  proof?: string
  initial: 'original' | 'proof' | 'saved'
  unsaved: boolean
  id?: string
  close: () => void
  apply: () => void
  busy: boolean
  error: string
  print: boolean
  stamp: (value: boolean) => void
  offset: number
  move: (value: number) => void
}) {
  const [original, show] = useState(initial === 'original')
  const [zoom, enlarge] = useState(false)
  const [saving, save] = useState(false)
  const [failure, warn] = useState('')
  const area = useRef<HTMLDivElement>(null)
  const saved = initial === 'saved'
  const src = original ? photo?.src : proof
  const kind = original ? '原图' : '封面'
  const dimensions = original && photo ? photo.naturalWidth + ' × ' + photo.naturalHeight : '630 × 900'
  async function download() {
    if (!src || saving) return
    save(true)
    warn('')
    try {
      await downloadImage(src, title, kind, id)
    } catch (e) {
      warn(msg(e))
    } finally {
      save(false)
    }
  }
  function toggleZoom() {
    enlarge(!zoom)
    requestAnimationFrame(() => {
      const box = area.current
      if (box) {
        box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
        box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
      }
    })
  }
  return (
    <Modal
      title={saved ? '书架封面' : '封面预览'}
      plate="books"
      close={close}
      footer={
        <div className="artActions">
          {!saved && (
            <Button disabled={!proof || busy || saving} onClick={() => (original ? show(false) : apply())}>
              {original ? '调整封面' : '用作封面'}
            </Button>
          )}
          <Button className="primary" disabled={!src || busy} busy={saving} onClick={() => void download()}>
            <Download size={19} />
            下载{kind}
          </Button>
        </div>
      }
    >
      <div className="artView">
        {!saved && (
          <div className="listenTabs">
            <button
              aria-pressed={original}
              onClick={() => {
                show(true)
                enlarge(false)
              }}
            >
              原图
            </button>
            <button
              aria-pressed={!original}
              disabled={!proof}
              onClick={() => {
                show(false)
                enlarge(false)
              }}
            >
              封面效果
            </button>
          </div>
        )}
        <Notice text={failure || error || (unsaved ? '原图未能存入本机，请在关闭前下载。' : '')} />
        <div key={kind} className={'artWindow' + (zoom ? ' enlarged' : '')} ref={area}>
          <button aria-label={zoom ? '缩小图片' : '放大图片'} onClick={toggleZoom}>
            <img src={src} alt={title + ' · ' + kind} />
          </button>
        </div>
        <div className="artCaption">
          <span>
            {dimensions} px · {src?.slice(11, src.indexOf(';')).toUpperCase()}
          </span>
          <button onClick={toggleZoom}>
            {zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
            {zoom ? '还原' : '放大'}
          </button>
        </div>
        {!original && !saved && (
          <div className="artAdjust jacketProof">
            <label>
              裁切
              <input
                aria-label="预览裁切位置"
                type="range"
                min="0"
                max="100"
                value={offset}
                style={{ '--played': offset + '%' } as CSSProperties}
                onChange={(e) => move(+e.target.value)}
              />
            </label>
            <div className="titleRow">
              印上书名
              <Toggle label="预览印上书名" checked={print} onChange={stamp} />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
