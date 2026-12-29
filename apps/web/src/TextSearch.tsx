import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { ChevronUp, ChevronDown, Search, ArrowLeft, X } from 'lucide-react'
import { chapterName, type PassagePage, type Clipping } from '@weiwan/shared'
import type { ReaderState } from './reading'
import { Button, IconBtn, Loading, Modal, Notice, Woodcut } from './ui'
import { msg, post } from './api'

type SearchRange = {
  through: number
  q: string
  all: boolean
  branch: string
  startId: string
  startPct: number
}
type Highlight = SearchRange & { chapter: string; position: number; clip?: Clipping }

// Keep the text nodes and exact newlines of the source. Excerpt offsets depend
// on textContent remaining unchanged even when a match spans a surrogate pair.
function paragraphs(text: string, term: string, position: number, clip?: Clipping) {
  const parts: ReactNode[] = []
  const expr = term ? new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null
  let count = 0,
    offset = 0
  text.split(/(\r?\n(?:[ \t]*\r?\n)+)/g).forEach((part, i) => {
    const start = offset
    offset += part.length
    if (i % 2) {
      parts.push(
        <span className="paraBreak" key={'p' + i}>
          {part}
        </span>,
      )
      return
    }
    // An empty inline box supplies the two-em indent without changing source offsets.
    if (part && !/^[\s　]/.test(part)) parts.push(<span className="indent" aria-hidden key={'i' + i} />)
    if (clip && clip.end > start && clip.start < offset) {
      const a = Math.max(0, clip.start - start),
        b = Math.min(part.length, clip.end - start)
      parts.push(
        part.slice(0, a),
        <mark key={'c' + i} className="spot">
          {part.slice(a, b)}
        </mark>,
        part.slice(b),
      )
      return
    }
    if (!expr) {
      parts.push(part)
      return
    }
    let cursor = 0
    for (const hit of part.matchAll(expr)) {
      const offset = hit.index!
      if (cursor < offset) parts.push(part.slice(cursor, offset))
      parts.push(
        <mark key={'m' + count} className={count === position ? 'spot' : ''}>
          {hit[0]}
        </mark>,
      )
      count++
      cursor = offset + hit[0].length
    }
    if (cursor < part.length) parts.push(part.slice(cursor))
  })
  return { parts, count }
}
export function useTextSearch(r: ReaderState, showClips: () => void) {
  const [range, choose] = useState<SearchRange>()
  const [spot, set] = useState<Highlight>()
  const target =
    spot && !r.busy && r.chapter?.id === spot.chapter && r.work?.book.active_branch_id === spot.branch
      ? spot
      : undefined
  const { parts, count } = useMemo(
    () => paragraphs(r.content, target?.q || '', target?.position || 0, target?.clip),
    [r.content, target?.q, target?.position, target?.clip],
  )
  useEffect(() => {
    if (!target) {
      set(undefined)
      return
    }
    const frame = requestAnimationFrame(() => {
      const mark = r.textRef.current?.querySelector('mark.spot')
      if (!mark) return
      if (mark.getBoundingClientRect().height > innerHeight * 0.6)
        window.scrollBy(0, mark.getBoundingClientRect().top - innerHeight * 0.24)
      else mark.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [target, r.textRef])
  function open(q = '') {
    if (r.busy || !r.work?.head_index || !r.chapter) return
    if (target && !target.clip && !q) choose(target)
    else
      choose({
        q,
        through: Math.min(r.index, r.work.head_index),
        all: false,
        branch: r.work.book.active_branch_id,
        startId: r.chapter.id,
        startPct: r.pct,
      })
  }
  function move(step: number) {
    if (target && count) set({ ...target, position: (target.position + count + step) % count })
  }
  async function openClip(clip: Clipping) {
    if (!r.work || !r.chapter || r.busy || r.work.book.active_branch_id !== clip.branch_id) return false
    const origin = target?.clip ? target : { startId: r.chapter.id, startPct: r.pct }
    if (!(await r.jump(clip.chapter_id))) return false
    set({
      startId: origin.startId,
      startPct: origin.startPct,
      branch: clip.branch_id,
      chapter: clip.chapter_id,
      position: 0,
      clip,
      q: '',
      through: r.index,
      all: false,
    })
    return true
  }
  const view = (
    <>
      {range && r.work && (
        <SearchDialog
          r={r}
          range={range}
          close={() => choose(undefined)}
          show={async (chapter, query) => {
            if (await r.jump(chapter)) {
              set({ ...query, chapter, position: 0 })
              choose(undefined)
            } else throw Error('未能打开这一章，请重试。')
          }}
        />
      )}
      {target?.clip ? (
        <div className="hitNav" role="group" aria-label="书摘定位">
          <Button
            className="quiet"
            onClick={() => {
              set(undefined)
              void r.jump(target.startId, target.startPct)
            }}
          >
            <ArrowLeft />
            回到原处
          </Button>
          <Button className="quiet" onClick={showClips}>
            全部书摘
          </Button>
          <IconBtn className="closeFind" label="结束书摘定位" onClick={() => set(undefined)}>
            <X />
          </IconBtn>
        </div>
      ) : (
        target && (
          <div className="hitNav" role="group" aria-label="正文查找导航">
            <IconBtn
              label="回到查找前"
              onClick={() => {
                set(undefined)
                void r.jump(target.startId, target.startPct)
              }}
            >
              <ArrowLeft />
            </IconBtn>
            <button className="keyword" aria-label="返回查找结果" onClick={() => choose(target)}>
              <Search size={16} />
              <span>{target.q}</span>
            </button>
            <span className="hitNumber" aria-live="polite">
              {count ? target.position + 1 : 0}/{count}
            </span>
            <IconBtn label="上一处" disabled={count < 2} onClick={() => move(-1)}>
              <ChevronUp />
            </IconBtn>
            <IconBtn label="下一处" disabled={count < 2} onClick={() => move(1)}>
              <ChevronDown />
            </IconBtn>
            <IconBtn label="结束查找" className="closeFind" onClick={() => set(undefined)}>
              <X />
            </IconBtn>
          </div>
        )
      )}
    </>
  )
  return { parts, view, open, openClip, highlighting: !!target, clear: () => set(undefined) }
}
function SearchDialog({
  r,
  range,
  show,
  close,
}: {
  r: ReaderState
  range: SearchRange
  show: (id: string, data: SearchRange) => Promise<void>
  close: () => void
}) {
  const w = r.work!,
    id = w.book.id
  const [text, edit] = useState(range.q)
  const [all, include] = useState(range.all)
  const [result, save] = useState<PassagePage>()
  const [loading, wait] = useState(false)
  const [error, warn] = useState('')
  const [opening, jumping] = useState(false)
  const reference = useRef<AbortController>()
  const q = text.trim()
  const through = all ? w.head_index : range.through
  const [attempt, retry] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  function request(end: number) {
    reference.current?.abort()
    const controller = new AbortController()
    reference.current = controller
    wait(true)
    warn('')
    void post<PassagePage>(
      '/books/' + id + '/passages',
      { q, through: end, branch_id: range.branch },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return
        save((prev) => (prev ? { items: prev.items.concat(data.items), more: data.more } : data))
      })
      .catch((e) => {
        if (!controller.signal.aborted) warn(msg(e))
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false)
      })
  }
  useEffect(() => {
    save(undefined)
    warn('')
    if (box.current?.closest('.dialogBody')) box.current.closest('.dialogBody')!.scrollTop = 0
    wait(!!q)
    if (!q) return
    const timer = setTimeout(() => request(through), 260)
    return () => {
      clearTimeout(timer)
      reference.current?.abort()
    }
  }, [q, through, attempt])
  function jump(chapter: string) {
    if (!q || opening) return
    jumping(true)
    void show(chapter, { ...range, q, all }).catch((e) => {
      warn(msg(e))
      jumping(false)
    })
  }
  return (
    <Modal title="查找正文" plate="lamp" drawer close={close}>
      <div className="passages" ref={box}>
        <div className="catalogControls">
          <label className="tocSearch">
            <Search size={16} />
            <input
              value={text}
              onChange={(e) => edit(e.target.value)}
              aria-label="正文关键词"
              type="search"
              maxLength={120}
              autoFocus
              disabled={opening}
              placeholder="输入人名、线索或原文片段"
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  result?.items.length === 1 &&
                  !result.more &&
                  !loading
                )
                  jump(result.items[0].id)
              }}
            />
          </label>
          <div className="searchScope">
            <span>
              {w.book.branch_name} · 第 1 – {through} 章
            </span>
            {range.through < w.head_index && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={all}
                  onChange={(e) => include(e.target.checked)}
                  disabled={opening}
                />
                包含后续章节
              </label>
            )}
          </div>
        </div>
        {!q ? (
          <div className="noHits">
            <Woodcut name="books" />
            <p>只查这条时间线的已写正文</p>
            <small>选择章节后，可以在文中逐处查看。</small>
          </div>
        ) : result && !result.items.length ? (
          <div className="noHits">
            <Woodcut name="archive" />
            <p>在所选章节中没有找到这段文字</p>
            <Button onClick={() => edit('')}>清空关键词</Button>
          </div>
        ) : null}
        {result && !!result.items.length && (
          <>
            <div className="resultCount">
              找到 {result.items.length}
              {result.more ? '+' : ''} 章 · 从最近一章开始
            </div>
            {result.items.map((hit) => (
              <button
                className="passage"
                key={hit.id}
                disabled={opening || r.busy}
                onClick={() => jump(hit.id)}
              >
                <b>
                  第 {hit.chapter_index} 章　{chapterName(hit.title)}
                </b>
                <span>
                  {[...hit.before].length === 22 ? '…' : ''}
                  {hit.before}
                  <mark>{hit.match}</mark>
                  {hit.after}
                  {[...hit.after].length === 36 ? '…' : ''}
                </span>
              </button>
            ))}
            {result.more && !error && !loading && (
              <Button
                className="moreResults"
                onClick={() => request(result.items[result.items.length - 1].chapter_index - 1)}
              >
                查找更早章节
                <ChevronDown />
              </Button>
            )}
          </>
        )}
        {loading && <Loading text="正在查找…" />}
        <Notice text={error} />
        {error && <Button onClick={() => retry((n) => n + 1)}>重新查找</Button>}
      </div>
    </Modal>
  )
}
