import { useMemo, useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  GitBranch,
  LocateFixed,
  Search,
  BookOpen,
  ArrowDownWideNarrow,
} from 'lucide-react'
import { type ChapterRef, chapterName, labels } from '@weiwan/shared'
import { fmt } from './api'
import { Button, IconBtn, Modal } from './ui'
import type { ReaderState } from './reading'
import { Cover } from './Cover'

const pageSize = 70
const filters = ['全部', '未读', '分支'] as const
export function Catalog({
  r,
  close,
  findText,
}: {
  r: ReaderState
  close: () => void
  findText: (query: string) => void
}) {
  const w = r.work!
  const [query, search] = useState('')
  const [filter, select] = useState<(typeof filters)[number]>('全部')
  const [descending, reverse] = useState(false)
  const [page, setPage] = useState<number>()
  const [locate, center] = useState(0)
  const shell = useRef<HTMLDivElement>(null)
  const current = r.liveChapter || r.chapter?.id
  const { completed, finished } = useMemo(() => {
    let completed = 0,
      finished = 0
    for (const ch of w.chapters) {
      if (ch.status !== 'completed') continue
      completed++
      if (ch.read_pct >= 0.98 || (ch.id === current && r.pct >= 0.98)) finished++
    }
    return { completed, finished }
  }, [w.chapters, current, r.pct])
  const forked = useMemo(
    () => new Set(w.branches.filter((b) => b.parent_id).map((b) => b.fork_index)),
    [w.branches],
  )
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const n = /^(?:第\s*)?(\d+)\s*(?:章|回|节)?$/.exec(q)
    const result = w.chapters.filter((c) => {
      if (
        filter === '未读' &&
        (c.status !== 'completed' || c.read_pct >= 0.98 || (c.id === current && r.pct >= 0.98))
      )
        return false
      if (filter === '分支' && !forked.has(c.chapter_index)) return false
      if (!q) return true
      if (n) return c.chapter_index === Number(n[1])
      return (
        !(c.status === 'planned' && w.book.spoiler_shield_enabled) &&
        chapterName(c.title).toLowerCase().includes(q)
      )
    })
    return descending ? result.reverse() : result
  }, [query, filter, descending, w.chapters, w.book.spoiler_shield_enabled, forked, current, r.pct])
  const at = matches.findIndex((c) => c.id === current)
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1)
  const activePage = Math.min(lastPage, page ?? Math.max(0, Math.floor(at / pageSize)))
  const groups = new Map<number, ChapterRef[]>()
  for (const c of matches.slice(activePage * pageSize, (activePage + 1) * pageSize)) {
    const list = groups.get(c.volume_index) || []
    list.push(c)
    groups.set(c.volume_index, list)
  }
  function here() {
    search('')
    select('全部')
    setPage(undefined)
    center((n) => n + 1)
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const root = shell.current
      const scroller = root?.closest('.dialogBody')
      if (!scroller) return
      const active = root?.querySelector('.tocItem.active')
      if (!active || page !== undefined || query || filter !== '全部') {
        scroller.scrollTop = 0
        return
      }
      const container = active.closest('details')
      if (container) container.open = true
      const item = active.getBoundingClientRect()
      scroller.scrollTop +=
        item.top - scroller.getBoundingClientRect().top - (scroller.clientHeight - item.height) / 2
    })
    return () => cancelAnimationFrame(frame)
  }, [locate, page, descending, query, filter, current])
  return (
    <Modal title="作品目录" plate="books" close={close} drawer>
      <div className="toc stack" ref={shell}>
        <div className="tocBook">
          <Cover book={w.book} />
          <div>
            <h2>{w.book.title}</h2>
            <small>
              {w.book.branch_name} · {w.book.chapter_count} 章 · {fmt(w.book.word_count)} 字
            </small>
            {!!completed && (
              <div className="catalogMeter">
                <div className="progressTrack" aria-hidden="true">
                  <i style={{ width: (finished / completed) * 100 + '%' }} />
                </div>
                <span>
                  读完 {finished} / {completed} 章
                </span>
              </div>
            )}
          </div>
        </div>
        <div className="catalogControls">
          <div className="row">
            <label className="tocSearch">
              <Search size={16} />
              <input
                type="search"
                aria-label="搜索目录"
                value={query}
                placeholder="输入章号或章名"
                maxLength={120}
                onChange={(e) => {
                  search(e.target.value)
                  setPage(0)
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.nativeEvent.isComposing &&
                    matches.length === 1 &&
                    !r.busy &&
                    matches[0].status !== 'planned'
                  ) {
                    const c = matches[0]
                    close()
                    const pct = c.id === current ? r.pct : c.read_pct
                    void r.jump(c.id, pct >= 0.98 ? 0 : pct)
                  }
                }}
              />
            </label>
            {w.head_index > 0 && (
              <Button className="quiet findPassage" disabled={r.busy} onClick={() => findText(query)}>
                查正文
              </Button>
            )}
            <IconBtn
              label={descending ? '按章号升序' : '按章号降序'}
              aria-pressed={descending}
              onClick={() => {
                reverse(!descending)
                setPage(0)
              }}
            >
              <ArrowDownWideNarrow />
            </IconBtn>
          </div>
          <div className="catalogFilters">
            {filters.map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  select(f)
                  setPage(0)
                }}
              >
                {f}
              </button>
            ))}
            <Button className="quiet" disabled={!current} onClick={here}>
              <LocateFixed />
              定位本章
            </Button>
          </div>
          {lastPage > 0 && (
            <div className="pageNav">
              <IconBtn label="目录上一页" disabled={!activePage} onClick={() => setPage(activePage - 1)}>
                <ChevronLeft />
              </IconBtn>
              <span>
                第 {activePage * pageSize + 1} – {Math.min((activePage + 1) * pageSize, matches.length)}{' '}
                项，共 {matches.length} 项
              </span>
              <IconBtn
                label="目录下一页"
                disabled={activePage === lastPage}
                onClick={() => setPage(activePage + 1)}
              >
                <ChevronRight />
              </IconBtn>
            </div>
          )}
        </div>
        {!matches.length && (
          <div className="noHits">
            <BookOpen />
            <p>没有符合条件的章节</p>
            <Button onClick={here}>重置筛选</Button>
          </div>
        )}
        {Array.from(groups, ([idx, chapters]) => (
          <details key={idx + '-' + activePage + '-' + filter + '-' + query} open>
            <summary>
              第 {idx} 卷　{w.volumes.find((v) => v.volume_index === idx)?.title}
            </summary>
            {chapters.map((c) => {
              const active = c.id === current
              const pct = active ? r.pct : c.read_pct
              return (
                <button
                  key={c.id}
                  disabled={r.busy || c.status === 'planned'}
                  aria-current={active ? 'location' : undefined}
                  className={'tocItem ' + (active ? 'active' : '')}
                  onClick={() => {
                    close()
                    void r.jump(c.id, pct >= 0.98 ? 0 : pct)
                  }}
                >
                  <span className="tocOrdinal">第 {c.chapter_index} 章</span>
                  <span className="tocLabel">
                    {c.status === 'planned' && w.book.spoiler_shield_enabled ? '待续' : chapterName(c.title)}
                  </span>
                  {forked.has(c.chapter_index) && <GitBranch aria-label="分支节点" size={14} />}
                  <small>
                    {c.status === 'completed'
                      ? active
                        ? Math.round(r.pct * 100) + '%'
                        : c.read_pct >= 0.98
                          ? '已读'
                          : c.read_pct
                            ? '在读'
                            : '未读'
                      : labels[c.status]}
                  </small>
                </button>
              )
            })}
          </details>
        ))}
      </div>
    </Modal>
  )
}
