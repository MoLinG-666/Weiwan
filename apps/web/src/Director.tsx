import { Choice } from './Choice'
import { usePrefetch } from './usePrefetch'
import { useEffect, useState, useMemo, type CSSProperties, type ReactNode } from 'react'
import { Manuscript } from './Manuscript'
import {
  ArrowRight,
  BookMarked,
  Quote,
  Clapperboard,
  GitFork,
  History,
  PenLine,
  RefreshCw,
  RotateCcw,
  Scissors,
  Send,
  SquarePen,
  TextSelect,
  X,
} from 'lucide-react'
import { categoryNames, chapterName, type Branch, type Revision, type Selected } from '@weiwan/shared'
import { request, post, put, msg, date, notify } from './api'
import type { ReaderState } from './reading'
import { Button, Field, IconBtn, Loading, Modal, Notice, submit } from './ui'

export function Timeline({ r, close }: { r: ReaderState; close: () => void }) {
  const w = r.work!
  const [edit, set] = useState<Branch>(),
    [name, rename] = useState(''),
    [error, warn] = useState('')
  const [query, filter] = useState('')
  const lines = useMemo(() => new Map(w.branches.map((b) => [b.id, b.name])), [w.branches])
  const visible = w.branches.filter((b) => b.name.toLowerCase().includes(query.trim().toLowerCase()))
  async function save() {
    if (!edit) return
    try {
      await put('/books/' + w.book.id + '/branches/' + edit.id, { name })
      await r.refresh()
      set(undefined)
      warn('')
    } catch (e) {
      warn(msg(e))
    }
  }
  return (
    <Modal title="平行时间线" plate="fork" close={close} drawer>
      <div className="branchIndex">
        <div className="branchIntro">
          <h3>{w.branches.length} 条时间线</h3>
          <p className="note">每条线都单独保留设定、记忆和阅读进度。</p>
          {w.branches.length > 4 && (
            <input
              type="search"
              aria-label="查找时间线"
              placeholder="按名称查找时间线"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
          )}
        </div>
        <Notice text={error} />
        {!visible.length && (
          <div className="noHits">
            <p>没有找到这条时间线</p>
            <Button onClick={() => filter('')}>清空关键词</Button>
          </div>
        )}
        {visible.map((b) => {
          const active = b.id === w.book.active_branch_id
          return (
            <div className={'timeline ' + (active ? 'active' : '')} key={b.id}>
              <div className="titleRow">
                <span className="row">
                  <b>{b.name}</b>
                  {active && <span className="badge">当前</span>}
                </span>
                <IconBtn
                  label={'重命名' + b.name}
                  disabled={r.busy}
                  onClick={() => {
                    set(b)
                    rename(b.name)
                  }}
                >
                  <PenLine />
                </IconBtn>
              </div>
              {edit?.id === b.id ? (
                <form className="row mt-3" onSubmit={submit(() => void save())}>
                  <input
                    aria-label="时间线名称"
                    autoFocus
                    maxLength={80}
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <Button type="submit">保存</Button>
                  <IconBtn label="取消" onClick={() => set(undefined)}>
                    <X />
                  </IconBtn>
                </form>
              ) : (
                <div className="titleRow mt-2">
                  <div className="lineHistory">
                    {b.parent_id ? (
                      <>
                        <span title={lines.get(b.parent_id)}>源自「{lines.get(b.parent_id) || '原线'}」</span>
                        第 {b.fork_index} 章分出
                      </>
                    ) : (
                      '初始时间线'
                    )}
                    <small>{date(b.created_at)}</small>
                  </div>
                  {!active && (
                    <Button
                      disabled={r.busy}
                      onClick={() => {
                        close()
                        void r.openLine(b.id)
                      }}
                    >
                      切换
                      <ArrowRight />
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
type Tool = 'rewrite' | 'fork' | 'versions'
function Alter({ r, tool, close }: { r: ReaderState; tool: Tool; close: () => void }) {
  const c = r.chapter!,
    book = r.work!.book
  const [instruction, set] = useState(''),
    [name, rename] = useState(''),
    [versions, load] = useState<Revision[]>(),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const after = tool === 'fork'
  useEffect(() => {
    if (tool === 'versions')
      void request<Revision[]>('/chapters/' + c.id + '/revisions')
        .then(load)
        .catch((e) => warn(msg(e)))
  }, [c.id, tool])
  async function restore(id: string) {
    wait(true)
    try {
      const data = await post<{ chapter_id: string; pending: boolean }>(
        '/chapters/' + c.id + '/revisions/' + id + '/restore',
        { revision: c.revision, branch_id: book.active_branch_id },
      )
      await r.refresh(data.chapter_id, 0)
      close()
      notify(data.pending ? '已恢复修订稿，归档后可以续写' : '已在新时间线恢复正文与记忆')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  function run() {
    close()
    void r.stream('/chapters/' + c.id + '/rewrite/stream', {
      mode: tool,
      instruction,
      branchName: name,
      expectedBranchId: book.active_branch_id,
    })
  }
  if (tool === 'versions')
    return (
      <Modal title="版本快照" plate="archive" close={close} large>
        <div className="stack">
          <h3>
            第 {c.chapter_index} 章 · {chapterName(c.title)} · v{c.revision}
          </h3>
          <Notice text={error} />
          {!versions && !error ? (
            <Loading />
          ) : !versions?.length ? (
            <p className="note">本章尚无旧版。手动修改、模型改写或重演后，可以在新线的这里恢复之前的版本。</p>
          ) : (
            <>
              <p className="note">恢复会创建一条新时间线，保留当前稿。未归档的旧稿恢复后仍需归档。</p>
              {versions.map((v) => (
                <details className="panel" key={v.id}>
                  <summary>
                    v{v.version_number} · {v.reason}
                    <small>{date(v.created_at)}</small>
                  </summary>
                  <div className="stack">
                    {v.title && <h3>{chapterName(v.title)}</h3>}
                    <div className="revision bodyText">{v.content}</div>
                    <Button className="self-end" busy={busy} onClick={() => void restore(v.id)}>
                      <RotateCcw />
                      恢复此版本
                    </Button>
                  </div>
                </details>
              ))}
            </>
          )}
        </div>
      </Modal>
    )
  return (
    <Modal
      plate={after ? 'fork' : 'pen'}
      title={after ? '从本章开启平行线' : '重写本章'}
      close={close}
      footer={
        <>
          <Button onClick={close}>取消</Button>
          <Button className="primary" disabled={!instruction.trim()} type="submit" form="alter">
            {after ? '分叉并续写' : '开始重写'}
          </Button>
        </>
      }
    >
      <form id="alter" onSubmit={submit(run)} className="stack">
        <p className="note">
          {after
            ? '保留本章，从章末的世界状态开始另一种后续。'
            : '回到本章开始前重新创作。旧版保存在快照和原时间线中，后续章节仍在原线上。'}
        </p>
        <Field label="创作指令">
          <textarea
            rows={4}
            required
            autoFocus
            maxLength={8000}
            value={instruction}
            onChange={(e) => set(e.target.value)}
            placeholder={after ? '如果主角选择了另一条路…' : '让对话更有张力，留住最后的悬念…'}
          />
        </Field>
        <Field label="时间线名称" hint="可选">
          <input
            maxLength={80}
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder="自动命名"
          />
        </Field>
      </form>
    </Modal>
  )
}
export function Director({ r, edit, editing }: { r: ReaderState; edit: () => void; editing: boolean }) {
  const { chapter: c, work: w } = r
  const [tool, choose] = useState<Tool>(),
    [waiting, wait] = useState(false)
  const { instruction, permanent: global, direct } = r
  const atEnd =
    !!w &&
    !!c &&
    c.status === 'completed' &&
    w.head_index === c.chapter_index &&
    !w.chapters.some((x) => x.chapter_index > c.chapter_index && x.status !== 'planned')
  const draft = usePrefetch(
    r,
    atEnd && !r.missing.length,
    !!(instruction.trim() || waiting || tool || editing),
  )
  if (!w || !c || (c.status !== 'completed' && c.status !== 'archive_failed')) return null
  async function again() {
    if (!r.models(['archivist'])) return
    wait(true)
    r.setError('')
    try {
      await post('/chapters/' + c!.id + '/branch-options/regenerate', {
        expectedBranchId: w!.book.active_branch_id,
      })
      await r.refresh(c!.id)
    } catch (e) {
      r.setError(msg(e))
    } finally {
      wait(false)
    }
  }
  function launch(id?: string) {
    if (!r.busy) void r.next({ branchOptionId: id })
  }
  function chapterAction(label: string, short: string, icon: ReactNode, onClick: () => void) {
    return (
      <Button className="quiet" aria-label={label} title={label} disabled={waiting} onClick={onClick}>
        {icon}
        <span className="actionDetail">{label}</span>
        <span className="actionBrief">{short}</span>
      </Button>
    )
  }
  const completed = c.status === 'completed'
  return (
    <section className="director stack">
      {atEnd && (
        <>
          {draft.status !== 'idle' && (
            <p className="note" role="status">
              {draft.status === 'ready'
                ? '下一章已备好，点击「追更下一章」即可阅读。选择其他走向会重新创作。'
                : draft.status === 'working'
                  ? '正在静默预生成下一章…'
                  : '预生成未完成 · ' + draft.error}
            </p>
          )}
          <div className="titleRow">
            <h2 className="ribbon">下一章的走向</h2>
            <Button className="quiet" busy={waiting} onClick={() => void again()}>
              {!waiting && <RefreshCw />}换一批
            </Button>
          </div>
          <div className="options">
            {c.options.map((o, i) => (
              <button key={o.id} disabled={waiting} onClick={() => launch(o.id)}>
                <span className="pathIndex" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <small>{o.style_tag}</small>
                <b>{o.title}</b>
                <p>{o.teaser}</p>
                <ArrowRight />
              </button>
            ))}
          </div>
          <form className="instructions leaf" onSubmit={submit(() => launch())}>
            <label htmlFor="direction" className="row">
              <Clapperboard size={18} />
              导演干预
            </label>
            <textarea
              id="direction"
              value={instruction}
              maxLength={8000}
              required
              rows={2}
              placeholder="比如，先别揭开谜底，让两个人在雨夜里互相试探…"
              onChange={(e) => direct(e.target.value, global)}
            />
            <div className="titleRow">
              <Choice
                name="干预范围"
                plate="fork"
                className="fit"
                value={global ? 'global' : 'next'}
                items={[
                  { value: 'next', label: '仅下一章', note: '这条指令只用于接下来这一章。' },
                  { value: 'global', label: '长期主线', note: '同时记入长期目标，用于后续规划。' },
                ]}
                pick={(v) => direct(instruction, v === 'global')}
              />
              <Button className="primary" type="submit" disabled={waiting || !instruction.trim()}>
                <Send />
                按指令续写
              </Button>
            </div>
            {instruction.trim() && <p className="note mt-2">选择上方走向时，也会带上这条指令。</p>}
          </form>
        </>
      )}
      <div
        className={completed ? 'chapterTools complete' : 'chapterTools'}
        role="group"
        aria-label="本章操作"
      >
        {chapterAction('修改本章', '修改', <PenLine />, edit)}
        {chapterAction('版本快照', '版本', <History />, () => choose('versions'))}
        {completed && chapterAction('重写本章', '重写', <SquarePen />, () => choose('rewrite'))}
        {completed && chapterAction('创建平行线', '分叉', <GitFork />, () => choose('fork'))}
      </div>
      {tool && <Alter r={r} tool={tool} close={() => choose(undefined)} />}
    </section>
  )
}
type Pick = Selected & { x: number; y: number }
type SelectionTool = 'edit' | 'replay' | 'lore'
function SelectionDialog({
  r,
  pick,
  tool,
  close,
}: {
  r: ReaderState
  pick: Pick
  tool: Exclude<SelectionTool, 'edit'>
  close: () => void
}) {
  const [instruction, set] = useState(''),
    [busy, wait] = useState(false),
    [error, warn] = useState('')
  const [category, choose] = useState('foreshadowing'),
    [name, rename] = useState(''),
    [lock, protect] = useState(true)
  const c = r.chapter!
  const root = '/chapters/' + c.id
  async function act() {
    if (tool === 'replay' && !r.models()) return
    wait(true)
    warn('')
    try {
      if (tool === 'lore') {
        await post(root + '/excerpt-lore', { ...pick, category, name, user_locked: lock })
        await r.refresh(c.id)
        close()
        notify('已摘录到当前时间线的故事圣经')
      } else if (tool === 'replay') {
        close()
        void r.stream(root + '/fork-from-excerpt/stream', { ...pick, instruction })
      }
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  const title = tool === 'lore' ? '摘录为设定' : '从此处重演'
  return (
    <Modal
      title={title}
      plate="pen"
      close={close}
      large
      footer={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            className="primary"
            type="submit"
            form="excerpt"
            busy={busy}
            disabled={tool === 'lore' ? !name.trim() : !instruction.trim()}
          >
            {tool === 'lore' ? '加入故事圣经' : '分叉并续写'}
          </Button>
        </>
      }
    >
      <form className="stack" onSubmit={submit(() => void act())} id="excerpt">
        <div className="quote">{pick.excerpt}</div>
        {tool === 'lore' ? (
          <>
            <div className="formGrid">
              <div className="field">
                <span>类别</span>
                <Choice
                  name="类别"
                  value={category}
                  pick={choose}
                  plate="archive"
                  items={Object.entries(categoryNames).map(([value, label]) => ({ value, label }))}
                />
              </div>
              <Field label="条目名称">
                <input
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  maxLength={250}
                />
              </Field>
            </div>
            <label className="check">
              <input type="checkbox" checked={lock} onChange={(e) => protect(e.target.checked)} />
              锁定此项，禁止 AI 覆盖
            </label>
          </>
        ) : (
          <>
            <p className="note">新时间线将保留选段及之前的文字，从选段末尾开始重新续写。原线不变。</p>
            <Field label="新的剧情方向">
              <textarea
                required
                autoFocus
                rows={3}
                maxLength={8000}
                value={instruction}
                onChange={(e) => set(e.target.value)}
                placeholder="接下来，你希望发生什么？"
              />
            </Field>
          </>
        )}
        <Notice text={error} />
      </form>
    </Modal>
  )
}
export function SelectTools({ r }: { r: ReaderState }) {
  const [pick, set] = useState<Pick>(),
    [tool, choose] = useState<SelectionTool>()
  const { chapter: c, work: w } = r
  useEffect(() => {
    const el = r.textRef.current
    if (!el || !c || !w || r.busy || (c.status !== 'completed' && c.status !== 'archive_failed') || tool)
      return
    let timer: number
    function find() {
      const s = window.getSelection()
      if (!s || s.isCollapsed || !s.rangeCount || !el?.contains(s.anchorNode) || !el.contains(s.focusNode)) {
        set(undefined)
        return
      }
      const range = s.getRangeAt(0),
        before = range.cloneRange()
      before.selectNodeContents(el)
      before.setEnd(range.startContainer, range.startOffset)
      const start = before.toString().length,
        end = start + range.toString().length
      const excerpt = c!.content.slice(start, end)
      if (!excerpt.trim() || excerpt.length > 30000) {
        set(undefined)
        return
      }
      const box = range.getBoundingClientRect()
      if (box.bottom < 0 || box.top > innerHeight) {
        set(undefined)
        return
      }
      const x = Math.min(innerWidth - 190, Math.max(190, box.left + box.width / 2))
      const y = box.top > 130 ? box.top - 55 : Math.max(62, Math.min(innerHeight - 60, box.bottom + 10))
      set({ start, end, excerpt, revision: c!.revision, branch_id: w!.book.active_branch_id, x, y })
    }
    function changed() {
      clearTimeout(timer)
      timer = window.setTimeout(find, 120)
    }
    function hide() {
      clearTimeout(timer)
      set(undefined)
      // Dragging a touch selection handle can scroll the document too.
      if (!window.getSelection()?.isCollapsed) changed()
    }
    document.addEventListener('selectionchange', changed)
    window.addEventListener('scroll', hide, { passive: true })
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', changed)
      window.removeEventListener('scroll', hide)
    }
  }, [c, w, r.busy, tool])
  if (!pick || !c || r.busy) return null
  const click = (v: SelectionTool) => {
    choose(v)
    window.getSelection()?.removeAllRanges()
  }
  const close = () => {
    choose(undefined)
    set(undefined)
  }
  if (tool === 'edit') return <Manuscript r={r} pick={pick} close={close} />
  if (tool) return <SelectionDialog r={r} pick={pick} tool={tool} close={close} />
  return (
    <div
      className="selectionBar"
      role="toolbar"
      aria-label="选段操作"
      style={{ '--pick-x': pick.x + 'px', '--pick-y': pick.y + 'px' } as CSSProperties}
      onMouseDown={(e) => e.preventDefault()}
    >
      {c.status === 'completed' && (
        <button
          onClick={() => {
            window.getSelection()?.removeAllRanges()
            set(undefined)
            void post<{ saved: boolean }>('/chapters/' + c.id + '/clippings', pick)
              .then(({ saved }) => notify(saved ? '已收进书摘，可从书签图标查看' : '这段话已在书摘里'))
              .catch((e) => notify(msg(e)))
          }}
        >
          <Quote />
          书摘
        </button>
      )}
      <button onClick={() => click('edit')}>
        <TextSelect />
        改写
      </button>
      {c.status === 'completed' && (
        <>
          {' '}
          <button onClick={() => click('replay')}>
            <Scissors />
            重演
          </button>
          <button aria-label="摘录" title="摘录为设定" onClick={() => click('lore')}>
            <BookMarked />
            设定
          </button>
        </>
      )}
      <IconBtn
        label="取消选中"
        onClick={() => {
          window.getSelection()?.removeAllRanges()
          set(undefined)
        }}
      >
        <X />
      </IconBtn>
    </div>
  )
}
