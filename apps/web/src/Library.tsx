import { CoverEditor } from './Studio'
import { ImagePlus } from 'lucide-react'
import { Choice } from './Choice'
import { lazy, memo, Suspense, useState, useEffect, useMemo, useRef } from 'react'
import {
  ArrowRight,
  ChevronRight,
  Search,
  Download,
  Settings2,
  BookOpen,
  LayoutGrid,
  List,
  Trash2,
  Ellipsis,
  HardDrive,
  Shuffle,
  Undo2,
  LibraryBig,
  ListOrdered,
  ArrowDownWideNarrow,
  Bookmark,
  GitBranch,
  Quote,
  X,
} from 'lucide-react'
import { chapterName, type Book, type ShelfBook, type Workspace } from '@weiwan/shared'
import { del, fmt, go, request, post, date, msg, useApp, notify, report } from './api'
import { Header, Button, IconBtn, Notice, Loading, Ask, Modal, Woodcut } from './ui'
import { seedKey, anotherIdea, undoKey } from './ideas'
import { Cover } from './Cover'
import { retryPositions } from './bookmarks'
import './library.css'

const ExportBook = lazy(() => import('./Transfer').then((m) => ({ default: m.ExportBook })))
const BookPreferences = lazy(() => import('./Transfer').then((m) => ({ default: m.BookPreferences })))

const catalogue = [
  {
    file: 'Tide',
    title: '退潮后，请签收',
    genre: '悬疑奇幻',
    intro: '邮局收到十年前的求救信。寄信人正是今天的收信人。',
    meta: '3 章',
  },
  {
    file: 'Tomorrow',
    title: '明天的底片',
    genre: '悬疑',
    intro: '底片能洗出明天的事。今天，照片里有个失踪七年的人。',
    meta: '3 章',
  },
] as const

function Trials({ books }: { books: ShelfBook[] }) {
  const [opening, start] = useState(''),
    [error, warn] = useState('')
  const lock = useRef(false)
  async function read(sample: (typeof catalogue)[number]) {
    if (lock.current) return
    lock.current = true
    start(sample.file)
    warn('')
    try {
      const found = books.find((b) => b.sample === sample.file)
      if (found) {
        go('book/' + found.id)
        return
      }
      const response = await fetch('/samples/' + sample.file + '.json')
      if (!response.ok) throw Error('无法打开试读文件，请重新载入后再试。')
      const data = await response.json()
      if (
        data.format !== 'weiwan' ||
        data.works?.length !== 1 ||
        data.works[0].books?.[0]?.title !== sample.title
      )
        throw Error('试读文件内容不完整')
      const result = await post<{ imported: { id: string }[] }>('/books/import?sample=' + sample.file, data)
      go('book/' + result.imported[0].id)
    } catch (e) {
      warn(msg(e))
    } finally {
      start('')
      lock.current = false
    }
  }
  return (
    <section className="trials" aria-label="本机试读">
      <div className="sampleGrid">
        {catalogue.map((item) => {
          const owned = books.some((b) => b.sample === item.file)
          return (
            <button
              className="trial"
              key={item.file}
              disabled={!!opening}
              onClick={() => void read(item)}
              aria-label={(owned ? '阅读' : '试读') + '《' + item.title + '》'}
            >
              <Cover book={item} />
              <div className="bookInfo">
                <h3>{item.title}</h3>
                <small>
                  {item.genre} · {item.meta}
                </small>
                <p>{item.intro}</p>
                <span className="readLink">
                  {opening === item.file ? '正在加入…' : owned ? '回到书中' : '试读'}
                  <ArrowRight size={15} />
                </span>
              </div>
            </button>
          )
        })}
      </div>
      <Notice text={error} />
    </section>
  )
}

function BookshopPrint() {
  return (
    <img className="shopPrint" src="/afternoon.webp" width={1275} height={710} alt="" draggable={false} />
  )
}
function IdeaDesk() {
  const [seed, setSeed] = useState(() => sessionStorage.getItem(seedKey) || '')
  const [original, remember] = useState<{ seed: string; draft: string | null }>()
  const ready = useApp((s) => s.loading || s.profiles.some((p) => p.defaults.includes('planner')))
  function change(v: string, shuffled = false) {
    if (!shuffled) remember(undefined)
    if (v !== seed) {
      sessionStorage.removeItem('weiwan.genesis.draft')
      sessionStorage.removeItem(undoKey)
    }
    setSeed(v)
    sessionStorage.setItem(seedKey, v)
  }
  return (
    <section className="desk ideaDesk">
      <BookshopPrint />
      <div className="deskText">
        <h1 className="inkTitle">开一本新书</h1>
        <p className="lead">写一句你想看的情节。</p>
        <div className="promptBox leaf">
          <textarea
            maxLength={5000}
            rows={2}
            value={seed}
            aria-label="一句话灵感"
            placeholder="那天，来还书的人已经去世十年了。"
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') go('new')
            }}
          />
          <div className="row">
            <button
              className="surprise"
              onClick={() => {
                if (!original && seed.trim())
                  remember({ seed, draft: sessionStorage.getItem('weiwan.genesis.draft') })
                change(anotherIdea(seed), true)
              }}
            >
              <Shuffle size={15} />
              换个灵感
            </button>
            {original && (
              <IconBtn
                label="恢复我的灵感"
                onClick={() => {
                  change(original.seed)
                  if (original.draft) sessionStorage.setItem('weiwan.genesis.draft', original.draft)
                }}
              >
                <Undo2 />
              </IconBtn>
            )}
            <Button className="primary" onClick={() => go('new')}>
              开始创作
              <ArrowRight />
            </Button>
          </div>
        </div>
        {!ready && (
          <button className="connectLink" onClick={() => go('settings')}>
            连接创作模型
            <ChevronRight size={14} />
          </button>
        )}
      </div>
    </section>
  )
}

function recentTitle(b: ShelfBook) {
  if (b.draft_status)
    return b.draft_status === 'generating' || b.draft_status === 'archiving' ? '查看创作进度' : '回到草稿'
  if (!b.chapter_count) return '开始第一章'
  return b.last_read_at || b.progress_pct || b.progress_index > 1 ? '继续阅读' : '开始阅读'
}
function NowReading({ book: b }: { book: ShelfBook }) {
  const chapter = b.progress_index || b.chapter_count
  const title = b.progress_title || (chapter === b.chapter_count ? b.latest_title : '')
  const percent = Math.round(b.progress_pct * 100)
  return (
    <section className="desk readingDesk" aria-label="阅读书签">
      <BookshopPrint />
      <div className="deskText">
        <div className="folio">
          <Bookmark size={15} fill="currentColor" />
          {b.draft_status
            ? b.draft_status === 'generating' || b.draft_status === 'archiving'
              ? '正在写作'
              : '未完成的草稿'
            : b.last_read_at
              ? '上次读到'
              : '最近加入'}
        </div>
        <h1 title={b.title} aria-label={recentTitle(b) + ' · ' + b.title}>
          <button onClick={() => go('book/' + b.id)}>{b.title}</button>
        </h1>
        {!!b.chapter_count && (
          <p className="lead">
            第 {chapter} 章{title ? '　' + chapterName(title) : ''}
          </p>
        )}
        {!!b.chapter_count && (
          <div className="bookPosition">
            <span title={b.branch_name}>{b.branch_name}</span>
            <div className="progressTrack">
              <i style={{ width: percent + '%' }} />
            </div>
            <span>本章 {percent}%</span>
          </div>
        )}
        <div className="recentActions">
          <Button className="primary" onClick={() => go('book/' + b.id)}>
            {recentTitle(b)}
            <ArrowRight />
          </Button>
          <Button className="quiet" onClick={() => go('book/' + b.id + '/catalog')}>
            <ListOrdered />
            目录
          </Button>
          {b.branch_count > 1 && (
            <Button
              className="quiet"
              aria-label={'查看《' + b.title + '》的分支'}
              onClick={() => go('book/' + b.id + '/lines')}
            >
              <GitBranch />
              分支
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
const groups = {
  all: '全部',
  clips: '有书摘',
  lines: '有分支',
  drafts: '待续写',
} as const
type Group = keyof typeof groups
function belongs(b: ShelfBook, group: Group) {
  return group === 'clips'
    ? b.clipping_count > 0
    : group === 'lines'
      ? b.branch_count > 1
      : group === 'drafts'
        ? !!b.draft_status || !b.chapter_count
        : true
}
const orders = {
  recent: '最近阅读',
  updated: '最近更新',
  created: '加入时间',
  words: '字数最多',
  title: '书名顺序',
} as const
type Order = keyof typeof orders
const readOrder = () => {
  const v = localStorage.getItem('weiwan.shelf.order')
  return v && Object.hasOwn(orders, v) ? (v as Order) : 'recent'
}
const sortRecent = (a: ShelfBook, b: ShelfBook) =>
  b.last_read_at.localeCompare(a.last_read_at) || b.updated_at.localeCompare(a.updated_at)
const Card = memo(function Card({ book: b, manage }: { book: ShelfBook; manage: (b: ShelfBook) => void }) {
  return (
    <article className={b.clipping_count ? 'bookCard withClips' : 'bookCard'}>
      <button className="openBook" onClick={() => go('book/' + b.id)} aria-label={'打开《' + b.title + '》'}>
        <Cover book={b} />
        <div className="bookInfo">
          <h3 title={b.title}>{b.title}</h3>
          <div className="genres">
            {[b.genre, ...b.tone_tags].filter(Boolean).slice(0, 2).join(' · ') || '自由创作'}
          </div>
          <div className="bookMeta">
            {b.chapter_count} 章 · {fmt(b.word_count)} 字
          </div>
          <div className="bookTime">{date(b.updated_at)} 更新</div>
          <div className="readLink">
            {b.progress_index && b.last_read_at && !b.draft_status
              ? '第 ' + b.progress_index + ' 章 · ' + Math.round(b.progress_pct * 100) + '%'
              : recentTitle(b)}
            <ChevronRight size={15} />
          </div>
        </div>
      </button>
      {!!b.clipping_count && (
        <button
          className="cardClips"
          onClick={() => go('book/' + b.id + '/clippings')}
          aria-label={'查看《' + b.title + '》的书摘'}
        >
          <Quote size={14} /> {b.clipping_count} 条书摘
        </button>
      )}
      <IconBtn label={'管理《' + b.title + '》'} onClick={() => manage(b)}>
        <Ellipsis />
      </IconBtn>
    </article>
  )
})
export function Library() {
  const [books, setBooks] = useState<ShelfBook[]>(),
    [error, setError] = useState(''),
    [search, setSearch] = useState(''),
    [showSearch, setShow] = useState(false)
  const [grid, setGrid] = useState(() => localStorage.getItem('view') !== 'list'),
    [order, sort] = useState<Order>(readOrder)
  const [exported, exportBook] = useState<ShelfBook>(),
    [prefs, configure] = useState<Book>(),
    [menu, setMenu] = useState<ShelfBook>(),
    [jacket, changeJacket] = useState<ShelfBook>(),
    [remove, setRemove] = useState(false)
  const [group, pick] = useState<Group>('all')
  const [samples, showSamples] = useState(false),
    [loadingPrefs, opening] = useState(false)
  const lastRequest = useRef(0)
  const searchBtn = useRef<HTMLDivElement>(null)
  const reload = async () => {
    const turn = ++lastRequest.current
    setError('')
    try {
      await retryPositions()
      const data = await request<ShelfBook[]>('/books?view=shelf')
      if (lastRequest.current === turn)
        setBooks(
          data.map((b) => ({
            ...b,
            last_read_at: b.last_read_at ?? '',
            draft_status: b.draft_status ?? null,
            progress_title: b.progress_title ?? '',
          })),
        )
    } catch (e) {
      if (lastRequest.current === turn) setError(msg(e))
    }
  }
  useEffect(() => {
    document.title = '未完书局 · 我的书架'
    void reload()
    const fresh = () => {
      if (!document.hidden) void reload()
    }
    function key(e: KeyboardEvent) {
      if (
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey
      )
        return
      if (e.key === '/' && searchBtn.current) {
        e.preventDefault()
        setShow(true)
      }
    }
    document.addEventListener('visibilitychange', fresh)
    document.addEventListener('keydown', key)
    return () => {
      ++lastRequest.current
      document.removeEventListener('visibilitychange', fresh)
      document.removeEventListener('keydown', key)
    }
  }, [])
  function layout(g: boolean) {
    setGrid(g)
    localStorage.setItem('view', g ? 'grid' : 'list')
  }
  async function preferences(b: ShelfBook) {
    opening(true)
    try {
      const w = await request<Workspace>('/books/' + b.id)
      setMenu(undefined)
      configure(w.book)
    } catch (e) {
      setMenu(undefined)
      report(e)
    } finally {
      opening(false)
    }
  }
  const recent = useMemo(
    () =>
      books?.reduce<ShelfBook | undefined>(
        (last, b) => ((b.chapter_count || b.draft_status) && (!last || sortRecent(b, last) < 0) ? b : last),
        undefined,
      ),
    [books],
  )
  const counts = useMemo(
    () =>
      (Object.keys(groups) as Group[]).map((key) => ({
        key,
        amount: books?.filter((b) => belongs(b, key)).length || 0,
      })),
    [books],
  )
  const active = counts.some((g) => g.key === group && g.amount) ? group : 'all'
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (books || [])
      .filter(
        (b) =>
          belongs(b, active) &&
          (!q ||
            [b.title, b.genre, b.synopsis, b.branch_name, ...b.tone_tags]
              .join(' ')
              .toLowerCase()
              .includes(q)),
      )
      .sort((a, b) =>
        order === 'recent'
          ? sortRecent(a, b)
          : order === 'title'
            ? a.title.localeCompare(b.title, 'zh-CN')
            : order === 'words'
              ? b.word_count - a.word_count
              : order === 'created'
                ? b.created_at.localeCompare(a.created_at)
                : b.updated_at.localeCompare(a.updated_at),
      )
  }, [books, search, order, active])
  const empty = books?.length === 0
  return (
    <>
      <Header />
      <main className="wrap library" aria-busy={!books && !error}>
        {books && !showSearch && (recent ? <NowReading book={recent} /> : <IdeaDesk />)}
        <div className="shelfHead">
          <div className="shelfTitle">
            <h2 className="ribbon">我的书架</h2>
            {!!books?.length && <span>{books.length} 本</span>}
          </div>
          {empty ? (
            <Button className="quiet importEntry" onClick={() => go('settings/data')}>
              <HardDrive />
              导入备份
            </Button>
          ) : (
            !!books?.length && (
              <div className="shelfTools" ref={searchBtn}>
                <IconBtn
                  label={showSearch ? '收起搜索' : '搜索'}
                  aria-expanded={showSearch}
                  onClick={() => {
                    setShow(!showSearch)
                    setSearch('')
                  }}
                >
                  {showSearch ? <X /> : <Search />}
                </IconBtn>
                <Choice
                  name="书架排序"
                  className="sortBooks"
                  leading={<ArrowDownWideNarrow size={20} />}
                  value={order}
                  items={Object.entries(orders).map(([value, label]) => ({ value, label }))}
                  pick={(value) => {
                    sort(value as Order)
                    localStorage.setItem('weiwan.shelf.order', value)
                  }}
                />
                <div className="seg">
                  <IconBtn
                    label="网格视图"
                    aria-pressed={grid}
                    className={grid ? 'chosen' : ''}
                    onClick={() => layout(true)}
                  >
                    <LayoutGrid />
                  </IconBtn>
                  <IconBtn
                    label="列表视图"
                    aria-pressed={!grid}
                    className={!grid ? 'chosen' : ''}
                    onClick={() => layout(false)}
                  >
                    <List />
                  </IconBtn>
                </div>
              </div>
            )
          )}
        </div>
        {showSearch && !!books?.length && (
          <div className="searchBooks row">
            <Search size={18} />
            <input
              type="search"
              value={search}
              placeholder="书名、题材、简介或分支"
              aria-label="搜索书架"
              autoFocus
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearch('')
                  setShow(false)
                }
              }}
            />
            <small role="status">{filtered.length} 本</small>
          </div>
        )}
        {!!books?.length && counts.some((g) => g.key !== 'all' && g.amount > 0) && (
          <nav className="shelfIndex" aria-label="筛选书架">
            {counts
              .filter((g) => g.amount)
              .map(({ key, amount }) => (
                <button type="button" key={key} aria-pressed={active === key} onClick={() => pick(key)}>
                  {groups[key]}
                  <small>{amount}</small>
                </button>
              ))}
          </nav>
        )}
        {error ? (
          <div className="row wrapRow">
            <Notice text={error} />
            <Button onClick={() => void reload()}>重新加载</Button>
          </div>
        ) : !books ? (
          <Loading />
        ) : empty ? (
          <>
            <p className="trialCaption">
              <BookOpen size={16} /> 书局试读 <span>两篇开场，离线也能看</span>
            </p>
            <Trials books={books} />
          </>
        ) : filtered.length ? (
          <div className={grid ? 'shelf gridView' : 'shelf listView'}>
            {filtered.map((b) => (
              <Card book={b} key={b.id} manage={setMenu} />
            ))}
          </div>
        ) : (
          <section className="empty">
            <Woodcut name="lamp" />
            <h3>没有找到相关作品</h3>
            <Button
              onClick={() => {
                setSearch('')
                pick('all')
              }}
            >
              清除搜索
            </Button>
          </section>
        )}
        {!!books?.length && (
          <div className="shelfExtras">
            <Button className="quiet" onClick={() => showSamples(true)}>
              <LibraryBig />
              精选试读
            </Button>
            <Button className="quiet" onClick={() => go('settings/data')}>
              <HardDrive />
              备份与导入
            </Button>
          </div>
        )}
      </main>
      {samples && books && (
        <Modal title="精选试读" plate="books" large close={() => showSamples(false)}>
          <Trials books={books} />
        </Modal>
      )}
      <Suspense fallback={<Loading />}>
        {exported && <ExportBook book={exported} close={() => exportBook(undefined)} />}
        {prefs && (
          <BookPreferences book={prefs} close={() => configure(undefined)} saved={() => void reload()} />
        )}
      </Suspense>
      {jacket && (
        <CoverEditor book={jacket} close={() => changeJacket(undefined)} saved={() => void reload()} />
      )}
      {menu && !remove && (
        <Modal title={'《' + menu.title + '》'} close={() => setMenu(undefined)}>
          <div className="shelfSummary">
            <Cover book={menu} />
            <div>
              <b>{menu.genre || '自由创作'}</b>
              <p>
                {menu.chapter_count} 章 · {fmt(menu.word_count)} 字
              </p>
              <small>{date(menu.updated_at)} 更新</small>
            </div>
          </div>
          <p className="bodyText mt-3 serif">{menu.synopsis}</p>
          <div className="actionList">
            <Button onClick={() => go('book/' + menu.id)}>
              <BookOpen />
              打开作品
              <ArrowRight />
            </Button>
            <Button onClick={() => go('book/' + menu.id + '/catalog')}>
              <ListOrdered />
              浏览目录
            </Button>
            {menu.branch_count > 1 && (
              <Button onClick={() => go('book/' + menu.id + '/lines')}>
                <GitBranch />
                平行时间线<small>{menu.branch_count} 条</small>
              </Button>
            )}
            <Button
              onClick={() => {
                changeJacket(menu)
                setMenu(undefined)
              }}
            >
              <ImagePlus />
              更换封面
            </Button>
            <Button busy={loadingPrefs} onClick={() => void preferences(menu)}>
              <Settings2 />
              作品设置
            </Button>
            <Button
              onClick={() => {
                setMenu(undefined)
                exportBook(menu)
              }}
            >
              <Download />
              导出作品
            </Button>
            <Button className="red" onClick={() => setRemove(true)}>
              <Trash2 />
              删除作品
            </Button>
          </div>
        </Modal>
      )}
      {menu && remove && (
        <Ask
          title="删除这本书？"
          close={() => setRemove(false)}
          accept={() => {
            void del('/books/' + menu.id)
              .then(() => {
                setMenu(undefined)
                setRemove(false)
                notify('已删除作品')
                return reload()
              })
              .catch((e) => {
                setRemove(false)
                setMenu(undefined)
                report(e)
              })
          }}
        >
          《{menu.title}》及所有章节、平行时间线、记忆和生成的封面原图将被永久删除。请先下载想保留的图片。
        </Ask>
      )}
    </>
  )
}
