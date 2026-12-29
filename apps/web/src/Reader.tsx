import { Manuscript } from './Manuscript'
import { CoverEditor } from './Studio'
import { Listen } from './Listen'
import { voiceParts } from '@weiwan/shared'
import { ExportBook, BookPreferences } from './Transfer'
import { useEffect, useState, useRef, lazy, Suspense, type CSSProperties } from 'react'
import {
  AlignLeft,
  Bookmark,
  Search,
  Maximize,
  Minimize,
  Ellipsis,
  BookMarked,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Headphones,
  ImagePlus,
  ListChecks,
  PenLine,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  ChevronDown,
  Download,
  Feather,
  Settings2,
  GitBranch,
  List,
  LoaderCircle,
  PanelRightOpen,
  RotateCcw,
  Square,
  Trash2,
  Type,
  ArrowUp,
} from 'lucide-react'
import { chapterName } from '@weiwan/shared'
import { fmt, go } from './api'
import { Ask, Button, IconBtn, Loading, Modal, Notice, Toggle } from './ui'
import { useReader, initialStyle, type ReaderState } from './reading'
import { Cover, bookMotif } from './Cover'
import { ChapterPlate } from './ChapterPlate'
import { Director, SelectTools, Timeline } from './Director'
import { useTextSearch } from './TextSearch'
import { Catalog } from './Catalog'
import { Clippings } from './Clippings'
const Notebook = lazy(() => import('./Notebook').then((m) => ({ default: m.Notebook })))
import './reader.css'

function Typeset({ r, close }: { r: ReaderState; close: () => void }) {
  const { style, adjust } = r
  const preview = Array.from((r.content || r.work?.book.synopsis || '').trimStart().slice(0, 118))
  const sample = (
    <div
      className={'sample ' + style.font}
      style={{
        fontSize: style.size,
        lineHeight: style.height,
        textIndent: style.indent === false ? 0 : '2em',
      }}
    >
      {preview.slice(0, 58).join('')}
      {preview.length > 58 ? '…' : ''}
    </div>
  )
  return (
    <Modal
      title="阅读排版"
      plate="lamp"
      close={close}
      footer={
        <>
          <Button className="quiet" onClick={() => adjust(initialStyle)}>
            <RotateCcw />
            恢复默认
          </Button>
          <Button className="primary" onClick={close}>
            完成
          </Button>
        </>
      }
    >
      <div className="stack typesetter">
        {sample}
        <div className="swatches">
          {(
            [
              ['paper', '暖纸'],
              ['white', '纯白'],
              ['mist', '雾蓝'],
              ['night', '暗夜'],
            ] as const
          ).map(([v, label]) => (
            <button
              type="button"
              className={'swatch theme-' + v}
              key={v}
              aria-pressed={style.theme === v}
              onClick={() => adjust({ theme: v })}
            >
              <b aria-hidden="true">文</b>
              {style.theme === v && <Check size={16} />}
              {label}
            </button>
          ))}
        </div>
        <div className="row">
          {(['serif', 'sans'] as const).map((v) => (
            <Button
              key={v}
              aria-pressed={style.font === v}
              className={'flex-1 ' + v + (style.font === v ? ' selected' : '')}
              onClick={() => adjust({ font: v })}
            >
              {v === 'serif' ? '宋体 · 衬线' : '黑体 · 无衬线'}
            </Button>
          ))}
        </div>
        {(
          [
            ['size', '字号', 14, 34, 1],
            ['height', '行距', 1.4, 2.8, 0.1],
            ['width', '页宽', 490, 1040, 10],
          ] as const
        ).map(([name, label, min, max, step]) => (
          <label className={'slider slider-' + name} key={name}>
            <span>{label}</span>
            <input
              type="range"
              aria-label={label}
              min={min}
              max={max}
              step={step}
              value={style[name]}
              onChange={(e) => adjust({ [name]: +e.target.value })}
            />
            <output>
              {style[name]}
              {name === 'height' ? '' : ' px'}
            </output>
          </label>
        ))}
        <div className="titleRow">
          <span>首行缩进两字</span>
          <Toggle
            label="首行缩进两字"
            checked={style.indent !== false}
            onChange={(indent) => adjust({ indent })}
          />
        </div>
      </div>
    </Modal>
  )
}
type Panel =
  | 'edit'
  | 'listen'
  | 'cover'
  | 'more'
  | 'export'
  | 'preferences'
  | 'notebook'
  | 'lines'
  | 'catalog'
  | 'typeset'
  | 'discard'
  | 'clippings'
type NativeChrome = { WeiwanFiles?: { appearance?: (name: string) => void } }
const surfaces = { paper: '#f8f3ea', white: '#ffffff', mist: '#e9edf6', night: '#161922' }
function surface(name: keyof typeof surfaces | 'library') {
  const bg = name === 'library' ? '#f8f4ed' : surfaces[name]
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
  document.documentElement.style.backgroundColor = bg
  ;(window as Window & NativeChrome).WeiwanFiles?.appearance?.(name)
}
export function Reader({
  bookId,
  immediate,
  initialPanel,
}: {
  bookId: string
  immediate: boolean
  initialPanel?: 'catalog' | 'clippings' | 'lines'
}) {
  const r = useReader(bookId, immediate),
    { work: w, chapter: c, style, busy, index, error, stage } = r
  const [panel, setPanel] = useState<Panel | undefined>(initialPanel),
    [focus, setFocus] = useState(false),
    [showHint, hint] = useState(false),
    [scrolled, setScrolled] = useState(false)
  const close = () => setPanel(undefined)
  const find = useTextSearch(r, () => setPanel('clippings'))
  const finder = useRef(find)
  finder.current = find
  const active = useRef(r)
  active.current = r
  useEffect(() => {
    if (initialPanel) history.replaceState(null, '', '#/book/' + bookId)
  }, [bookId])
  useEffect(() => {
    surface(style.theme)
  }, [style.theme])
  useEffect(() => {
    document.body.classList.add('reading')
    return () => {
      document.body.classList.remove('reading')
      surface('library')
    }
  }, [])
  useEffect(() => {
    if (!focus) return
    hint(true)
    const timer = setTimeout(() => hint(false), 2900)
    return () => {
      clearTimeout(timer)
      hint(false)
    }
  }, [focus])
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.isComposing ||
        e.repeat ||
        e.defaultPrevented ||
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        window.getSelection()?.toString()
      )
        return
      const state = active.current
      if (!state.work) return
      if (e.key === '/' && !state.busy && state.work.head_index) {
        e.preventDefault()
        finder.current.open()
        return
      }
      if (e.key === 'Escape') {
        if (finder.current.highlighting) {
          finder.current.clear()
          return
        }
        setFocus(false)
        return
      }
      if (e.key === 'f' || e.key === 'F') {
        setFocus((v) => !v)
        return
      }
      if (e.key === 'c' || e.key === 'C') {
        setPanel('catalog')
        return
      }
      if (e.key === 't' || e.key === 'T') {
        setPanel('typeset')
        return
      }
      if ((e.key === 'b' || e.key === 'B') && !state.busy && state.work.head_index) {
        setPanel('clippings')
        return
      }
      if (state.busy || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      const dest = state.work.chapters.find(
        (x) => x.chapter_index === state.index + (e.key === 'ArrowRight' ? 1 : -1) && x.status !== 'planned',
      )
      if (dest) {
        e.preventDefault()
        void state.jump(dest.id)
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])
  useEffect(() => {
    const watch = () => setScrolled(window.scrollY > 600)
    watch()
    window.addEventListener('scroll', watch, { passive: true })
    return () => window.removeEventListener('scroll', watch)
  }, [])
  if (!w)
    return (
      <div className="narrow">
        <Button className="quiet mt-8" onClick={() => go('')}>
          <ArrowLeft />
          书架
        </Button>
        {error ? (
          <>
            <Notice text={error} />
            <Button onClick={() => void r.start()}>重试</Button>
          </>
        ) : (
          <Loading text="正在翻开书页…" />
        )}
      </div>
    )
  const b = w.book
  const prev = w.chapters.find((x) => x.chapter_index === index - 1),
    next = w.chapters.find((x) => x.chapter_index === index + 1 && x.status !== 'planned')
  const atEnd = c?.status === 'completed' && w.head_index === index
  const maintenance =
    atEnd &&
    c?.branch_id === b.active_branch_id &&
    !next &&
    (!w.chapters.some((x) => x.status === 'planned') ||
      c.warnings.some((v) => v.startsWith('后续大纲待补充') || v.startsWith('阶段大事记待补充')))
  const needsResume = c && ['failed', 'archive_failed', 'paused'].includes(c.status)
  const title = chapterName(r.title) || '故事即将开始'
  const props = {
    '--read-size': style.size + 'px',
    '--measure': style.width + 'px',
    '--leading': style.height,
  } as CSSProperties
  return (
    <div
      className={'reader theme-' + style.theme + (focus ? ' focused' : '') + (busy ? ' writing' : '')}
      style={props}
    >
      <header className="readHead">
        <div className="row min-w-0 breadcrumb">
          <IconBtn label="回到书架" onClick={() => go('')}>
            <ChevronLeft />
          </IconBtn>
          <a className="toLibrary" href="#/">
            书架
          </a>
          <span className="separator" />
          <button className="bookTitle" onClick={() => setPanel('catalog')}>
            {b.title}
          </button>
          {!!index && <span className="currentNum">第 {index} 章</span>}
        </div>
        <div className="readerActions row">
          {!busy && !!c?.content && (
            <span className="readPercent" title="本章进度">
              {Math.round(r.pct * 100)}%
            </span>
          )}
          {!busy && !!w.head_index && (
            <IconBtn label="我的书摘" title="我的书摘 (B)" onClick={() => setPanel('clippings')}>
              <Bookmark />
            </IconBtn>
          )}
          <IconBtn label="沉浸阅读" className="focusMode" onClick={() => setFocus(true)}>
            <Maximize />
          </IconBtn>
        </div>
        <div
          className="readLine"
          role="progressbar"
          aria-label="本章进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(r.pct * 100)}
        >
          <i style={{ width: r.pct * 100 + '%' }} />
        </div>
      </header>
      <nav className="readNav" aria-label="阅读工具">
        <Button className="quiet" onClick={() => setPanel('catalog')} aria-label="目录" title="目录 (C)">
          <List />
          <span>目录</span>
        </Button>
        <Button
          className="quiet"
          onClick={() => setPanel('lines')}
          aria-label="平行时间线"
          title={r.liveBranch || b.branch_name}
        >
          <GitBranch />
          <span className="lineName">{r.liveBranch || b.branch_name}</span>
          <span className="smallNav">分支</span>
        </Button>
        <Button className="quiet" onClick={() => setPanel('typeset')} aria-label="排版" title="排版 (T)">
          <Type />
          <span>排版</span>
        </Button>
        <Button className="quiet" onClick={() => setPanel('notebook')} aria-label="故事手记">
          <PanelRightOpen className="deskIcon" />
          <BookMarked className="mobileIcon" />
          <span>手记</span>
        </Button>
        <Button className="quiet" onClick={() => setPanel('more')} aria-label="更多操作">
          <Ellipsis />
          <span>更多</span>
        </Button>
      </nav>
      {focus && (
        <>
          <div className="focusProgress">
            <i style={{ width: r.pct * 100 + '%' }} />
          </div>
          <IconBtn label="退出沉浸阅读" className="exitFocus" onClick={() => setFocus(false)}>
            <Minimize />
          </IconBtn>
          {showHint && (
            <div role="status" className="focusHint">
              点两侧翻屏，点中间退出沉浸阅读
            </div>
          )}
        </>
      )}
      {!busy && c?.content && (
        <Listen reader={r} open={panel === 'listen'} show={() => setPanel('listen')} close={close} />
      )}
      {panel === 'edit' && c && !busy && <Manuscript key={'edit-' + c.id} r={r} close={close} />}
      {panel === 'cover' && (
        <CoverEditor
          book={b}
          close={close}
          saved={(cover) => r.setWork((prev) => prev && { ...prev, book: { ...prev.book, cover } })}
        />
      )}
      {panel === 'more' && (
        <Modal title="阅读与作品" plate="books" close={close}>
          <div className="bookSummary">
            <Cover book={b} />
            <div>
              <h3>{b.title}</h3>
              <p>
                {b.branch_name} · {b.chapter_count} 章 · {fmt(b.word_count)} 字
              </p>
            </div>
          </div>
          <div className="actionList">
            <Button
              onClick={() => {
                close()
                setFocus(true)
              }}
            >
              <Maximize />
              沉浸阅读
            </Button>
            {!!w.head_index && (
              <Button
                disabled={busy}
                onClick={() => {
                  close()
                  find.open()
                }}
              >
                <Search />
                查找正文
              </Button>
            )}
            {!busy && c?.content && (
              <Button onClick={() => setPanel('listen')}>
                <Headphones />
                听书
              </Button>
            )}
            <Button onClick={() => setPanel('cover')}>
              <ImagePlus />
              更换封面
            </Button>
            <Button onClick={() => setPanel('export')}>
              <Download />
              导出作品
            </Button>
            <Button disabled={busy} onClick={() => setPanel('preferences')}>
              <Settings2 />
              作品设置
            </Button>
            <Button onClick={r.connect}>
              <Feather />
              {r.missing.length ? '连接创作模型' : '创作模型'}
            </Button>
          </div>
          <div className="shortcuts note">
            ← / → 切换已写章节　 C 目录　 B 书摘　 T 排版　 F 沉浸阅读　 / 查正文
          </div>
        </Modal>
      )}
      {busy && (
        <div className="liveBar" role="status">
          <LoaderCircle className="animate-spin" size={17} />
          <span>{stage}</span>
          <small>{fmt(r.words)} 字</small>
          <Button className="quiet" disabled={!r.task} onClick={r.stop}>
            <Square size={14} />
            停止生成
          </Button>
        </div>
      )}
      <main className="readMain">
        {!index && !busy ? (
          <section className="frontispiece">
            <Cover book={b} />
            <h1 className="inkTitle">{b.title}</h1>
            <div className="row note">
              <BookOpen size={16} />
              {b.genre || voiceParts(b.pov_mode).label} · {w.lore_count} 条初始设定
            </div>
            <p>{b.synopsis}</p>
            <Notice text={error} />
            {!!r.missing.length && (
              <p className="note">开写前请先连接创作模型，同一个模型可以兼任三个角色。</p>
            )}
            <Button className="primary big" onClick={() => void r.next()}>
              <Feather />
              开写第一章
              <ArrowRight />
            </Button>
          </section>
        ) : (
          <>
            <section className={'chapterHeading' + (title.length > 7 ? ' longHeading' : '')}>
              <ChapterPlate motif={bookMotif(b)} />
              <div className="chapterNum">
                <span className="chapterOrdinal">{index ? '第 ' + index + ' 章' : '正在准备'}</span>
                {!busy && c?.content && (
                  <div className="chapterActions">
                    <button type="button" onClick={() => setPanel('listen')}>
                      <Headphones size={17} />
                      听书
                    </button>
                    {(c.status === 'completed' || c.status === 'archive_failed') && (
                      <button type="button" onClick={() => setPanel('edit')}>
                        <PenLine size={16} />
                        修改
                      </button>
                    )}
                  </div>
                )}
              </div>
              <h1>{title}</h1>
              <div className="row note">
                {(r.liveBranch || b.branch_name) !== '主线' && (
                  <>
                    <span>{r.liveBranch || b.branch_name}</span>
                    <span>·</span>
                  </>
                )}
                <span>{fmt(r.words)} 字</span>
                {!busy && (
                  <>
                    <span>·</span>
                    <span>约 {Math.max(1, Math.ceil(r.words / 500))} 分钟</span>
                  </>
                )}
              </div>
            </section>
            <article
              ref={r.textRef}
              className={
                'prose ' +
                style.font +
                (busy ? ' streaming' : '') +
                (style.indent !== false ? ' indented' : '')
              }
              aria-label="小说正文"
              onClick={(e) => {
                if (!focus || window.getSelection()?.toString()) return
                const area = e.currentTarget.getBoundingClientRect()
                const px = (e.clientX - area.left) / area.width
                if (px > 0.28 && px < 0.72) setFocus(false)
                else {
                  const leading = parseFloat(getComputedStyle(e.currentTarget).lineHeight)
                  window.scrollBy(
                    0,
                    (px < 0.5 ? -1 : 1) * Math.max(leading, Math.floor(innerHeight / leading - 1) * leading),
                  )
                }
              }}
            >
              {find.parts}
            </article>
            {busy && !r.content && <Loading text={stage + '…'} />}
            {busy ? (
              <div className="draftEnd">
                <i />
                进度实时保存在本机
              </div>
            ) : (
              <>
                <div className="endSign">
                  <i />
                  <span>未完</span>
                  <i />
                </div>
                <Notice text={error || c?.error || ''} />
                {c?.status === 'archive_failed' && !c.error && (
                  <p className="note">新版已保存在本机。归档会调用模型更新故事记忆，完成后可以续写。</p>
                )}
                {needsResume && (
                  <div className="recover row wrapRow">
                    <Button
                      className="primary"
                      onClick={() => void r.stream('/chapters/' + c.id + '/resume/stream')}
                    >
                      <Feather />
                      {c.status === 'archive_failed'
                        ? c.error
                          ? '重试归档'
                          : '归档本章'
                        : c.content
                          ? '断点续写'
                          : '重新生成'}
                    </Button>
                    <Button className="quiet" onClick={() => setPanel('discard')}>
                      <Trash2 />
                      放弃草稿
                    </Button>
                  </div>
                )}
                {maintenance && c && (
                  <div className="row wrapRow recover">
                    <span className="note">本章已保留，可单独补充后续规划和阶段记忆。</span>
                    <Button onClick={() => void r.stream('/chapters/' + c.id + '/maintenance/stream')}>
                      <RotateCcw />
                      补充规划
                    </Button>
                  </div>
                )}
                <div className="chapterNav">
                  {prev ? (
                    <Button className="quiet" onClick={() => void r.jump(prev.id)}>
                      <ChevronLeft />
                      上一章
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button className="quiet" onClick={() => setPanel('catalog')}>
                    <AlignLeft />
                    目录
                  </Button>
                  {next ? (
                    <Button className="primary" onClick={() => void r.jump(next.id)}>
                      下一章
                      <ChevronRight />
                    </Button>
                  ) : atEnd ? (
                    <Button className="primary" onClick={() => void r.next()}>
                      <Feather />
                      {r.instruction.trim() ? '按指令追更' : '追更下一章'}
                    </Button>
                  ) : (
                    <span />
                  )}
                </div>
                {atEnd && !next && !!r.missing.length && (
                  <div className="connectModel">
                    <span>离线可读，续写需连接模型。</span>
                    <Button className="quiet" onClick={r.connect}>
                      连接模型
                      <ChevronRight />
                    </Button>
                  </div>
                )}
                <Director key={c?.id} r={r} edit={() => setPanel('edit')} editing={panel === 'edit'} />
                {!!c?.warnings.length && (
                  <details className="review">
                    <summary>
                      <ListChecks size={18} aria-hidden="true" />
                      一致性与用词提示
                      <span>{c.warnings.length}</span>
                      <ChevronDown size={16} aria-hidden="true" />
                    </summary>
                    {c.warnings.map((s, i) => (
                      <p key={i}>{s}</p>
                    ))}
                  </details>
                )}
              </>
            )}
          </>
        )}
      </main>
      {!focus && !find.highlighting && scrolled && (
        <div className="floatTools">
          {busy && (
            <IconBtn label="跳到最新" onClick={() => window.scrollTo(0, document.body.scrollHeight)}>
              <ChevronsDown />
            </IconBtn>
          )}
          <IconBtn label="回到章首" onClick={() => window.scrollTo(0, 0)}>
            <ArrowUp />
          </IconBtn>
        </div>
      )}
      <SelectTools r={r} key={c?.id} />
      {r.needed && (
        <Modal
          title="连接创作模型"
          plate="pen"
          close={() => r.setNeeded('')}
          footer={
            <>
              <Button onClick={() => r.setNeeded('')}>继续阅读</Button>
              <Button className="primary" onClick={r.connect}>
                前往设置
                <ArrowRight />
              </Button>
            </>
          }
        >
          <div className="stack">
            <p>请先为{r.needed}选择模型。同一个模型可以兼任多个角色。</p>
            <p className="note">阅读进度已在本机保留。连接后返回这本书，再选择想读的走向。</p>
          </div>
        </Modal>
      )}
      {panel === 'lines' && <Timeline r={r} close={close} />}
      {panel === 'catalog' && (
        <Catalog
          r={r}
          close={close}
          findText={(q) => {
            close()
            find.open(q)
          }}
        />
      )}
      {find.view}
      {panel === 'clippings' && <Clippings r={r} close={close} open={find.openClip} />}
      {panel === 'typeset' && <Typeset r={r} close={close} />}
      {panel === 'export' && <ExportBook book={b} close={close} />}
      {panel === 'preferences' && (
        <BookPreferences
          book={b}
          close={close}
          saved={(w) => {
            r.setWork(w)
            document.title = w.book.title + ' · 未完书局'
          }}
        />
      )}
      {panel === 'notebook' && (
        <Suspense
          fallback={
            <Modal title="故事手记" close={close}>
              <Loading />
            </Modal>
          }
        >
          <Notebook r={r} close={close} />
        </Suspense>
      )}
      {panel === 'discard' && (
        <Ask
          title="放弃当前草稿？"
          close={close}
          label="放弃草稿"
          accept={() => {
            close()
            void r.discard()
          }}
        >
          本章已生成的内容会被清除，之前完成的章节不会改变。
        </Ask>
      )}
    </div>
  )
}
