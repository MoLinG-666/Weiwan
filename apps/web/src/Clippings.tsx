import type { Clipping, ClippingPage } from '@weiwan/shared'
import { chapterName } from '@weiwan/shared'
import { ArrowUpRight, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { del, msg, request } from './api'
import type { ReaderState } from './reading'
import { Button, IconBtn, Loading, Modal, Notice, Woodcut } from './ui'

export function Clippings({
  r,
  close,
  open,
}: {
  r: ReaderState
  close: () => void
  open: (item: Clipping) => Promise<boolean>
}) {
  const book = r.work!.book
  const [search, type] = useState('')
  const q = search.trim()
  const [error, warn] = useState('')
  const [data, set] = useState<ClippingPage>()
  const [order, sort] = useState<'recent' | 'chapter'>(() =>
    localStorage.getItem('weiwan.clippings.order') === 'chapter' ? 'chapter' : 'recent',
  )
  const [offset, page] = useState(0)
  const [version, refresh] = useState(0)
  const [pending, confirm] = useState('')
  const [busy, wait] = useState(false)
  const [loading, load] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const [expanded, expand] = useState('')
  const [foldable, measure] = useState(new Set<string>())
  useEffect(() => {
    if (!list.current || !data) return
    const nodes = list.current.querySelectorAll('blockquote')
    const watcher = new ResizeObserver(() => {
      const clipped = new Set<string>()
      nodes.forEach((node, i) => {
        if (node.classList.contains('expanded') || node.scrollHeight > node.clientHeight + 1)
          clipped.add(data.items[i].id)
      })
      measure(clipped)
    })
    nodes.forEach((node) => watcher.observe(node))
    return () => watcher.disconnect()
  }, [data])
  const base = '/books/' + book.id + '/clippings'
  useEffect(() => {
    const controller = new AbortController()
    load(true)
    warn('')
    if (!offset) {
      set(undefined)
      confirm('')
      expand('')
      if (list.current) list.current.closest('.dialogBody')?.scrollTo(0, 0)
    }
    const args = new URLSearchParams({ branch_id: book.active_branch_id, q, order, offset: String(offset) })
    const timer = window.setTimeout(
      () => {
        void request<ClippingPage>(base + '?' + args, 'GET', undefined, controller.signal)
          .then((result) => {
            if (controller.signal.aborted) return
            set((prev) => ({
              items: offset && prev ? prev.items.concat(result.items) : result.items,
              more: result.more,
              total: result.total,
            }))
          })
          .catch((e) => {
            if (!controller.signal.aborted) warn(msg(e))
          })
          .finally(() => {
            if (!controller.signal.aborted) load(false)
          })
      },
      q && !offset ? 180 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [book.active_branch_id, base, q, order, offset, version])
  async function remove(c: Clipping) {
    wait(true)
    warn('')
    try {
      await del(base + '/' + c.id)
      confirm('')
      if (data?.items.length === 1 && data.more) {
        page(0)
        refresh((n) => n + 1)
      } else
        set(
          (prev) =>
            prev && {
              ...prev,
              total: Math.max(0, prev.total - 1),
              items: prev.items.filter((x) => x.id !== c.id),
            },
        )
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  async function visit(c: Clipping) {
    wait(true)
    warn('')
    try {
      if (await open(c)) close()
      else warn('原文未能打开，请重新载入后再试。')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal drawer title="我的书摘" plate="post" close={close}>
      <div className="clippings" ref={list}>
        <div className="clipSearch">
          <p>
            {book.title}　/　{book.branch_name}
          </p>
          <label className="tocSearch">
            <Search size={16} />
            <input
              aria-label="搜索书摘"
              type="search"
              placeholder="搜摘录或章节名"
              maxLength={120}
              value={search}
              disabled={busy}
              onChange={(e) => {
                type(e.target.value)
                page(0)
              }}
            />
          </label>
          <div className="clipOrder">
            <span role="status">
              {data ? (q ? '找到 ' : '共 ') + data.total + ' 条' : loading ? '查找中…' : ''}
            </span>
            {(['recent', 'chapter'] as const).map((key) => (
              <button
                type="button"
                key={key}
                disabled={busy}
                aria-pressed={order === key}
                onClick={() => {
                  if (key !== order) {
                    page(0)
                    sort(key)
                    localStorage.setItem('weiwan.clippings.order', key)
                  }
                }}
              >
                {key === 'recent' ? '最新摘录' : '原文顺序'}
              </button>
            ))}
          </div>
        </div>
        {!loading && data && !data.items.length && (
          <div className="noHits">
            <Woodcut name={q ? 'lamp' : 'pen'} />
            {q ? (
              <>
                <p>没有找到这段话</p>
                <Button onClick={() => type('')}>清空搜索</Button>
              </>
            ) : (
              <>
                <p>读到喜欢的句子，选中后点「书摘」。</p>
                <small>书摘只在这条时间线里，创作时不会发给模型。</small>
              </>
            )}
          </div>
        )}
        {data?.items.map((c) => (
          <article key={c.id} className="clipping">
            <small>
              第 {c.chapter_index} 章　{chapterName(c.title)}
            </small>
            <blockquote className={expanded === c.id ? 'expanded' : ''}>{c.excerpt}</blockquote>
            <div className="row">
              {pending === c.id ? (
                <>
                  <span>移除这条书摘？</span>
                  <Button className="quiet" disabled={busy} onClick={() => confirm('')}>
                    取消
                  </Button>
                  <Button disabled={busy} className="red" onClick={() => void remove(c)}>
                    确认移除
                  </Button>
                </>
              ) : (
                <>
                  <Button className="quiet" disabled={busy || r.busy} onClick={() => void visit(c)}>
                    回到原文
                    <ArrowUpRight />
                  </Button>
                  {foldable.has(c.id) && (
                    <Button className="quiet" onClick={() => expand(expanded === c.id ? '' : c.id)}>
                      {expanded === c.id ? '收起' : '展开'}
                    </Button>
                  )}
                  <IconBtn label="移除书摘" disabled={loading || busy} onClick={() => confirm(c.id)}>
                    <Trash2 />
                  </IconBtn>
                </>
              )}
            </div>
          </article>
        ))}
        {error && (
          <>
            <Notice text={error} />
            <Button
              onClick={() => {
                page(0)
                refresh((n) => n + 1)
              }}
            >
              重新加载
            </Button>
          </>
        )}
        {loading ? (
          <Loading />
        ) : (
          data?.more &&
          !error && (
            <Button
              className="quiet w-full"
              disabled={busy}
              onClick={() => {
                page(data.items.length)
                refresh((n) => n + 1)
              }}
            >
              更多书摘
            </Button>
          )
        )}
      </div>
    </Modal>
  )
}
