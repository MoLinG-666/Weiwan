import { Choice } from './Choice'
import { useEffect, useState, useRef } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  History,
  Lock,
  LockOpen,
  PenLine,
  Plus,
  RotateCcw,
  Save,
  ScanText,
  Trash2,
  Waypoints,
} from 'lucide-react'
import {
  categoryNames,
  Category,
  LoreInput,
  type Lore,
  type LorePage,
  type Workspace,
  type Outline,
  type Activity,
  type Chapter,
} from '@weiwan/shared'
import { request, post, put, msg, date } from './api'
import { Ask, Button, Field, IconBtn, Loading, Modal, Notice, Toggle, Woodcut } from './ui'
import { Tags, BeatFields } from './Fields'
import type { ReaderState } from './reading'
import { fmt } from './api'
import { Sources } from './Research'
import { effortTitle, Effort, type Snapshot } from '@weiwan/shared'
import './notebook.css'

type Props = { r: ReaderState }
const tabs = [
  ['lore', '故事圣经', BookOpen],
  ['outline', '暗线大纲', Waypoints],
  ['audit', '记忆变更', History],
  ['lens', '透视镜', ScanText],
] as const
export type NotebookTab = (typeof tabs)[number][0]
export function Notebook({ r, close, tab = 'lore' }: Props & { close: () => void; tab?: NotebookTab }) {
  const [active, set] = useState<NotebookTab>(tab)
  return (
    <Modal
      drawer
      large
      title="故事手记"
      plate={
        active === 'lore' ? 'pen' : active === 'outline' ? 'fork' : active === 'audit' ? 'archive' : 'lamp'
      }
      close={close}
    >
      <nav className="tabs" role="tablist">
        {tabs.map(([id, n, I]) => (
          <button role="tab" key={id} aria-selected={id === active} onClick={() => set(id)}>
            <I />
            {n}
          </button>
        ))}
      </nav>
      <div
        key={active + '/' + r.work!.book.active_branch_id + '/' + (r.busy ? 'live' : 'saved')}
        className="tabBody"
      >
        {active === 'lore' ? (
          <Bible r={r} />
        ) : active === 'outline' ? (
          <Blueprint r={r} />
        ) : active === 'audit' ? (
          <Memory r={r} />
        ) : r.liveChapter || r.chapter ? (
          <Lens key={r.liveChapter + r.stage} id={r.liveChapter || r.chapter!.id} />
        ) : (
          <p className="note">写完第一章后，可以查看实际发送的提示词和用量。</p>
        )}
      </div>
    </Modal>
  )
}
function Bible({ r }: Props) {
  const w = r.work!,
    book = w.book,
    path = '/books/' + book.id + '/lore'
  const [page, set] = useState<LorePage>(),
    [category, choose] = useState<Category>('character'),
    [search, find] = useState('')
  const [edit, select] = useState<Lore | 'new'>(),
    [remove, ask] = useState<Lore>(),
    [error, warn] = useState('')
  const [status, message] = useState('')
  const [offset, setOffset] = useState(0),
    [revision, reload] = useState(0),
    [pending, loading] = useState(true)
  const amount = 40
  const query = JSON.stringify([book.active_branch_id, category, search, offset])
  const [loadedQuery, markLoaded] = useState('')
  const filtered = loadedQuery === query ? page?.items : undefined
  useEffect(() => {
    const controller = new AbortController()
    loading(true)
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams({
          category,
          q: search.trim(),
          offset: String(offset),
          limit: String(amount),
          branch_id: book.active_branch_id,
        })
        void request<LorePage | Lore[]>(path + '?' + params, 'GET', undefined, controller.signal)
          .then((result) => {
            if (controller.signal.aborted) return
            // A running server from before the upgrade may return the entire list.
            let data: LorePage
            if (Array.isArray(result)) {
              const counts: LorePage['counts'] = {}
              const q = search.trim().toLowerCase()
              const matches = result.filter((l) => {
                counts[l.category] = (counts[l.category] || 0) + 1
                return (
                  l.category === category &&
                  (!q ||
                    [l.name, ...l.aliases, ...l.keywords, l.static_profile, l.dynamic_state, ...l.knowledge]
                      .join(' ')
                      .toLowerCase()
                      .includes(q))
                )
              })
              data = { counts, offset, items: matches.slice(offset, offset + amount), total: matches.length }
            } else data = result
            if (offset > 0 && offset >= data.total) {
              setOffset(Math.max(0, offset - amount))
              return
            }
            set(data)
            markLoaded(query)
            warn('')
          })
          .catch((e) => {
            if (!controller.signal.aborted) warn(msg(e))
          })
          .finally(() => {
            if (!controller.signal.aborted) loading(false)
          })
      },
      search ? 180 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [category, path, offset, search, revision, book.active_branch_id])
  function refresh() {
    reload((n) => n + 1)
  }
  async function save(value: LoreInput, old?: Lore) {
    const payload = { ...value, updated_at: old?.updated_at, branch_id: book.active_branch_id }
    if (old) await put(path + '/' + old.id, payload)
    else await post(path, payload)
    if (!old || value.category !== category) {
      const adding = page?.counts[value.category] || 0
      setOffset(Math.floor(adding / amount) * amount)
      find('')
    }
    choose(value.category)
    select(undefined)
    refresh()
    await r.refresh()
    message(old ? '条目已更新' : '已加入故事圣经')
    warn('')
  }
  async function erase(l: Lore) {
    try {
      await request(path + '/' + l.id, 'DELETE', { branch_id: book.active_branch_id })
      refresh()
      await r.refresh()
      message('已删除「' + l.name + '」')
      warn('')
    } catch (e) {
      warn(msg(e))
    } finally {
      ask(undefined)
    }
  }
  if (edit)
    return (
      <LoreForm
        entry={edit === 'new' ? undefined : edit}
        category={category}
        save={save}
        back={() => select(undefined)}
      />
    )
  return (
    <section className="stack">
      <div className="titleRow">
        <input
          type="search"
          placeholder="搜索当前分类"
          aria-label="搜索设定"
          value={search}
          maxLength={300}
          onChange={(e) => {
            setOffset(0)
            find(e.target.value)
          }}
        />
        <Button disabled={r.busy} className="primary" onClick={() => select('new')}>
          <Plus />
          新增设定
        </Button>
      </div>
      <div className="filters">
        {Category.options.map((k) => (
          <button
            key={k}
            aria-pressed={category === k}
            onClick={() => {
              choose(k)
              setOffset(0)
              find('')
              message('')
            }}
          >
            {categoryNames[k]}
            <small>{page?.counts[k] || 0}</small>
          </button>
        ))}
      </div>
      <p className="note loreWarning">「{book.branch_name}」最新设定，可能含剧透。锁定后不会自动改写。</p>
      <Notice text={error} />
      {status && (
        <p role="status" className="success note">
          {status}
        </p>
      )}
      {page && page.total > amount && (
        <div className="pageNav">
          <IconBtn
            label="设定上一页"
            disabled={pending || offset === 0}
            onClick={() => setOffset(offset - amount)}
          >
            <ChevronLeft />
          </IconBtn>
          <span>
            {page.offset + 1} – {Math.min(page.offset + amount, page.total)} / {page.total} 项
          </span>
          <IconBtn
            label="设定下一页"
            disabled={pending || page.offset + amount >= page.total}
            onClick={() => setOffset(offset + amount)}
          >
            <ChevronRight />
          </IconBtn>
        </div>
      )}
      {pending && !error && !filtered ? (
        <Loading />
      ) : error && !filtered ? (
        <Button onClick={refresh}>重试</Button>
      ) : !filtered?.length ? (
        <div className="noHits">
          <Woodcut name="archive" />
          <p>当前分类没有匹配的条目。</p>
        </div>
      ) : (
        filtered.map((l) => (
          <details key={l.id} className="cardPanel loreCard">
            <summary>
              <span className="loreName">
                <i aria-hidden="true">{Array.from(l.name.trim())[0]}</i>
                <span>
                  {l.name}
                  {!!l.aliases.length && <small>{l.aliases.slice(0, 2).join('、')}</small>}
                </span>
              </span>
              <span className="row">
                {l.always_include && <span className="badge">常驻</span>}
                {l.user_locked && <Lock size={15} />}
                <small>
                  {l.status === 'resolved'
                    ? '已回收'
                    : l.status === 'archived'
                      ? '已归档'
                      : category === 'foreshadowing'
                        ? '待回收'
                        : ''}
                </small>
                <ChevronDown size={16} />
              </span>
            </summary>
            <div className="stack smallGap">
              {l.aliases.length > 0 && <p className="note">别名 · {l.aliases.join('、')}</p>}
              <p>{l.static_profile || '未填写静态设定'}</p>
              {!!l.dynamic_state && (
                <div className="quote">
                  <b>当前状态</b>
                  <p>{l.dynamic_state}</p>
                </div>
              )}
              {!!l.knowledge.length && (
                <details>
                  <summary>角色亲知 · {l.knowledge.length}</summary>
                  <ol className="facts">
                    {l.knowledge.map((k, i) => (
                      <li key={i}>{k}</li>
                    ))}
                  </ol>
                </details>
              )}
              {l.keywords.length > 0 && <p className="note">触发词 · {l.keywords.join('、')}</p>}
              <div className="titleRow">
                <Button
                  className="quiet"
                  disabled={r.busy}
                  onClick={() =>
                    void save({ ...l, user_locked: !l.user_locked }, l).catch((e) => warn(msg(e)))
                  }
                >
                  {l.user_locked ? <LockOpen /> : <Lock />}
                  {l.user_locked ? '解除锁定' : '锁定设定'}
                </Button>
                <div className="row">
                  <IconBtn label="编辑条目" disabled={r.busy} onClick={() => select(l)}>
                    <PenLine />
                  </IconBtn>
                  <IconBtn label="删除条目" disabled={r.busy} onClick={() => ask(l)}>
                    <Trash2 />
                  </IconBtn>
                </div>
              </div>
            </div>
          </details>
        ))
      )}
      {remove && (
        <Ask title="删除设定？" close={() => ask(undefined)} accept={() => void erase(remove)}>
          「{remove.name}」将从当前时间线移除，不会修改已写的正文。
        </Ask>
      )}
    </section>
  )
}
function LoreForm({
  entry,
  category,
  save,
  back,
}: {
  entry?: Lore
  category: Category
  save: (v: LoreInput, old?: Lore) => Promise<void>
  back: () => void
}) {
  const [v, set] = useState<LoreInput>(
    entry || {
      category,
      name: '',
      static_profile: '',
      dynamic_state: '',
      user_locked: false,
      knowledge: [],
      aliases: [],
      keywords: [],
      status: 'active',
      always_include: false,
    },
  )
  const [error, warn] = useState(''),
    [busy, wait] = useState(false)
  function change(x: Partial<LoreInput>) {
    set((d) => ({ ...d, ...x }))
  }
  async function apply() {
    wait(true)
    warn('')
    try {
      await save(LoreInput.parse(v), entry)
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <div className="stack">
      <div className="titleRow">
        <Button className="quiet" onClick={back}>
          <ChevronLeft />
          返回条目
        </Button>
        <h3>{entry ? '修改设定' : '新增设定'}</h3>
      </div>
      <div className="formGrid">
        <div className="field">
          <span>分类</span>
          <Choice
            name="分类"
            value={v.category}
            pick={(category) => change({ category: category as Category })}
            plate="archive"
            items={Category.options.map((k) => ({ value: k, label: categoryNames[k] }))}
          />
        </div>
        <Field label="名称">
          <input
            maxLength={250}
            autoFocus
            value={v.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        </Field>
      </div>
      <Tags label="别名" values={v.aliases} change={(aliases) => change({ aliases })} />
      <Tags label="触发词" values={v.keywords} change={(keywords) => change({ keywords })} />
      <Field label="静态设定">
        <textarea
          rows={4}
          value={v.static_profile}
          onChange={(e) => change({ static_profile: e.target.value })}
        />
      </Field>
      <Field label="动态状态">
        <textarea
          rows={4}
          value={v.dynamic_state}
          onChange={(e) => change({ dynamic_state: e.target.value })}
        />
      </Field>
      {v.category === 'character' && (
        <Field label="角色亲知" hint="每行一条">
          <textarea
            rows={4}
            value={v.knowledge.join('\n')}
            onChange={(e) => change({ knowledge: e.target.value.split('\n') })}
            onBlur={() => change({ knowledge: v.knowledge.filter((x) => x.trim()) })}
          />
        </Field>
      )}
      <div className="field">
        <span>状态</span>
        <Choice
          name="状态"
          value={v.status}
          plate="lamp"
          pick={(status) => change({ status: status as Lore['status'] })}
          items={[
            { value: 'active', label: v.category === 'foreshadowing' ? '待回收' : '生效' },
            { value: 'resolved', label: '已回收' },
            { value: 'archived', label: '已归档' },
          ]}
        />
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={v.always_include}
          onChange={(e) => change({ always_include: e.target.checked })}
        />
        每章都注入此设定
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={v.user_locked}
          onChange={(e) => change({ user_locked: e.target.checked })}
        />
        锁定设定，禁止自动修改
      </label>
      <Notice text={error} />
      <Button className="primary self-end" disabled={!v.name.trim()} busy={busy} onClick={() => void apply()}>
        <Save />
        保存设定
      </Button>
    </div>
  )
}
function Blueprint({ r }: Props) {
  const b = r.work!.book,
    path = '/books/' + b.id + '/outlines'
  const [hidden, hide] = useState(b.spoiler_shield_enabled),
    [data, set] = useState<Outline>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(''),
    [status, message] = useState('')
  const load = () =>
    request<Outline>(path)
      .then(set)
      .catch((e) => warn(msg(e)))
  useEffect(() => {
    if (!hidden && !data) void load()
  }, [hidden])
  async function save() {
    wait(true)
    warn('')
    try {
      const result = await put<Outline>(path, { ...data, branch_id: b.active_branch_id })
      set(result)
      await r.refresh()
      message('已更新当前时间线的大纲')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  async function shield(on: boolean) {
    try {
      r.setWork(await put<Workspace>('/books/' + b.id, { spoiler_shield_enabled: on }))
      hide(on)
    } catch (e) {
      warn(msg(e))
    }
  }
  if (hidden)
    return (
      <div className="shield">
        <div aria-hidden className="blurText">
          {Array.from({ length: 11 }, (_, i) => (
            <i key={i} style={{ width: [82, 94, 76, 100, 68][i % 5] + '%' }} />
          ))}
        </div>
        <div className="paper stack">
          <Woodcut name="post" />
          <h2>先留一点悬念</h2>
          <p>大纲包含未来情节和伏笔的答案。</p>
          <Button className="primary" onClick={() => hide(false)}>
            <Eye />
            揭开剧透
          </Button>
        </div>
      </div>
    )
  if (!data) return error ? <Notice text={error} /> : <Loading />
  return (
    <div className="stack">
      <div className="titleRow">
        <span className="row note">
          默认防剧透
          <Toggle
            label="默认防剧透"
            disabled={r.busy}
            checked={b.spoiler_shield_enabled}
            onChange={(on) => void shield(on)}
          />
        </span>
        <Button className="quiet" onClick={() => hide(true)}>
          <EyeOff />
          收起大纲
        </Button>
      </div>
      <Field label="全书总纲">
        <textarea
          rows={8}
          value={data.master_outline}
          onChange={(e) => set({ ...data, master_outline: e.target.value })}
        />
      </Field>
      {data.volumes.map((v, i) => (
        <details className="panel" key={v.id}>
          <summary>
            卷 {v.volume_index} · {v.title}{' '}
            <small>
              {v.start_chapter}–{v.end_chapter} 章
            </small>
          </summary>
          <div className="stack">
            <Field label="卷名">
              <input
                value={v.title}
                onChange={(e) =>
                  set({
                    ...data,
                    volumes: data.volumes.map((a, n) => (i === n ? { ...a, title: e.target.value } : a)),
                  })
                }
              />
            </Field>
            <Field label="卷纲">
              <textarea
                rows={8}
                value={v.outline}
                onChange={(e) =>
                  set({
                    ...data,
                    volumes: data.volumes.map((a, n) => (i === n ? { ...a, outline: e.target.value } : a)),
                  })
                }
              />
            </Field>
          </div>
        </details>
      ))}
      <h3 className="ribbon">待写章纲</h3>
      {!data.chapters.length && <p className="note">当前没有待写草纲。下次追更会重新规划。</p>}
      {data.chapters.map((c, i) => (
        <details className="panel" key={c.id}>
          <summary>
            第 {c.chapter_index} 章 · {c.beat_sheet.chapter_title}
          </summary>
          <BeatFields
            beat={c.beat_sheet}
            change={(v) =>
              set({ ...data, chapters: data.chapters.map((a, n) => (i === n ? { ...a, beat_sheet: v } : a)) })
            }
          />
        </details>
      ))}
      <div className="titleRow">
        <h3>长期主线指令</h3>
        <Button
          className="quiet"
          onClick={() => set({ ...data, goals: [...data.goals, { id: '', instruction: '' }] })}
        >
          <Plus />
          新增
        </Button>
      </div>
      {data.goals.map((g, i) => (
        <div className="row" key={i}>
          <textarea
            aria-label={'长期指令 ' + (i + 1)}
            rows={3}
            value={g.instruction}
            onChange={(e) =>
              set({
                ...data,
                goals: data.goals.map((a, n) => (i === n ? { ...a, instruction: e.target.value } : a)),
              })
            }
          />
          <IconBtn
            label="移除指令"
            onClick={() => set({ ...data, goals: data.goals.filter((_, n) => n !== i) })}
          >
            <Trash2 />
          </IconBtn>
        </div>
      ))}
      {data.digests.length > 0 && (
        <>
          <h3>阶段大事记</h3>
          {data.digests.map((d) => (
            <details className="panel" key={d.start_chapter}>
              <summary>
                第 {d.start_chapter} 至 {d.end_chapter} 章
              </summary>
              <div className="bodyText">{d.summary}</div>
            </details>
          ))}
        </>
      )}
      <Notice text={error} />
      {status && <p className="success note">{status}</p>}
      <Button className="primary self-end" disabled={r.busy} busy={busy} onClick={() => void save()}>
        <Save />
        保存大纲与指令
      </Button>
    </div>
  )
}
type Audit = Omit<Activity, 'after' | 'before'> & {
  after: Record<string, unknown>
  before: Record<string, unknown> | null
}
function description(value: Audit['before']) {
  if (!value) return '尚未建立'
  if (value.name)
    return [
      value.name,
      value.static_profile,
      value.dynamic_state,
      Array.isArray(value.knowledge) && value.knowledge.length ? '已知 · ' + value.knowledge.join('；') : '',
      value.status === 'resolved' ? '已回收' : '',
    ]
      .filter(Boolean)
      .join('\n')
  if (value.beat_sheet_json) return JSON.stringify(JSON.parse(String(value.beat_sheet_json)), null, 2)
  return String(value.outline ?? value.title ?? '')
}
function ChapterFacts({ c }: { c: Chapter }) {
  return (
    <details className="panel">
      <summary>第 {c.chapter_index} 章 · 摘要与事件因果</summary>
      <div className="stack smallGap">
        <small>{c.timeline_marker}</small>
        <p>{c.summary}</p>
        {c.events.map((x, i) => (
          <div key={i} className="fact">
            <b>{x.event}</b>
            <p>{x.cause}</p>
            <small>知情者 · {x.witnesses.join('、') || '未记录'}</small>
          </div>
        ))}
        {c.warnings.map((a, i) => (
          <Notice text={a} key={i} />
        ))}
      </div>
    </details>
  )
}
function Memory({ r }: Props) {
  const [logs, set] = useState<Audit[]>(),
    [error, warn] = useState(''),
    [offset, page] = useState(0),
    [status, message] = useState('')
  const [ask, confirm] = useState<{ id: string; batch: boolean }>()
  const [filter, choose] = useState('all')
  const top = useRef<HTMLDivElement>(null)
  const path = '/books/' + r.work!.book.id + '/memory-logs'
  async function load() {
    set(await request<Audit[]>(path + '?limit=60&offset=' + offset))
  }
  useEffect(() => {
    void load().catch((e) => warn(msg(e)))
  }, [path, offset])
  async function undo() {
    if (!ask) return
    warn('')
    message('')
    confirm(undefined)
    try {
      const result = await post<{ count: number }>('/memory-logs/' + ask.id + '/rollback', {
        batch: ask.batch,
      })
      await load()
      await r.refresh()
      message('已撤销 ' + result.count + ' 项变更。')
    } catch (e) {
      warn(msg(e))
    }
    top.current?.scrollIntoView({ block: 'nearest' })
  }
  const filtered = logs?.filter((l) => filter === 'all' || l.target_type === filter)
  return (
    <div className="stack" ref={top}>
      {r.chapter?.status === 'completed' && <ChapterFacts c={r.chapter} />}
      <div className="titleRow">
        <h3 className="ribbon">自动变更</h3>
        <Choice
          className="fit"
          name="筛选变更"
          plate="archive"
          value={filter}
          pick={choose}
          items={[
            { value: 'all', label: '全部记录' },
            { value: 'lore_entry', label: '设定与记忆' },
            { value: 'chapter', label: '章节规划' },
            { value: 'volume', label: '卷纲' },
          ]}
        />
      </div>
      <Notice text={error} />
      {status && (
        <p className="note success">
          <Check size={16} className="inline-block" />
          {status}
        </p>
      )}
      {!logs && !error ? (
        <Loading />
      ) : !filtered?.length ? (
        <p className="note">本页没有对应的变更记录。</p>
      ) : (
        filtered.map((a, i) => {
          const group = filtered.filter((l) => l.batch_id === a.batch_id && !l.rolled_back)
          const touched = a.rolled_back
            ? '已撤销'
            : a.action === 'create'
              ? '新增'
              : a.action === 'resolve'
                ? '回收'
                : '更新'
          return (
            <div className="audit" key={a.id}>
              {filtered[i - 1]?.batch_id !== a.batch_id && (
                <div className="titleRow">
                  <small>
                    第 {a.chapter_index} 章 · {date(a.created_at)}
                  </small>
                  {a.target_type === 'lore_entry' && group.length > 0 && (
                    <Button
                      className="quiet"
                      disabled={r.busy}
                      onClick={() => confirm({ id: group[0].id, batch: true })}
                    >
                      <RotateCcw />
                      撤销本次归档
                    </Button>
                  )}
                </div>
              )}
              <details className="cardPanel">
                <summary>
                  <span>{String(a.after.name || a.after.title || '章纲变更')}</span>
                  <span className="row">
                    <small>{touched}</small>
                    <ChevronDown size={16} />
                  </span>
                </summary>
                <div className="stack smallGap">
                  <b>修改前</b>
                  <p className="quote">{description(a.before)}</p>
                  <b>修改后</b>
                  <p className="quote">{description(a.after)}</p>
                  {!a.rolled_back && (
                    <Button
                      className="self-end"
                      disabled={r.busy}
                      onClick={() => confirm({ id: a.id, batch: false })}
                    >
                      <RotateCcw />
                      撤销此条
                    </Button>
                  )}
                </div>
              </details>
            </div>
          )
        })
      )}
      <div className="titleRow">
        <Button disabled={!offset} className="quiet" onClick={() => page(offset - 60)}>
          <ChevronLeft />
          较新记录
        </Button>
        <Button disabled={logs?.length !== 60} className="quiet" onClick={() => page(offset + 60)}>
          较早记录
          <ChevronRight />
        </Button>
      </div>
      {ask && (
        <Ask
          title={ask.batch ? '撤销这次归档的设定变更？' : '撤销此条变更？'}
          danger={false}
          label="确认撤销"
          accept={() => void undo()}
          close={() => confirm(undefined)}
        >
          正文和摘要会保留。受影响的条目若已锁定或被后续修改，本次撤销将取消。
        </Ask>
      )}
    </div>
  )
}

export function Lens({ id }: { id: string }) {
  const [data, setData] = useState<Snapshot>(),
    [error, setError] = useState('')
  useEffect(() => {
    void request<Snapshot>('/chapters/' + id + '/context-snapshot')
      .then(setData)
      .catch((e) => setError(msg(e)))
  }, [id])
  if (error) return <Notice text={error} />
  if (!data) return <Loading />
  if (!data.layers) return <p className="note">本章还没有发送正文请求。</p>
  const usage = data.usage
  return (
    <div className="stack lens">
      <div>
        <h3>执笔 · {data.model}</h3>
        {data.thinking && (
          <p className="note">
            思考设置 · {effortTitle(Effort.catch('auto').parse(data.thinking), data.thinking_protocol)}
          </p>
        )}
        <p className="note">
          第 {data.attempts || 1} 次写入 · 输入估算 {fmt(data.input_estimate)} / {fmt(data.budget)} Tokens
        </p>
        {!!data.checkpoints?.length && (
          <p className="note">
            篇幅提醒 · 目标 {fmt(data.checkpoints[0].target)} 字，已在{' '}
            {data.checkpoints.map((point) => fmt(point.written)).join('、')}{' '}
            字处提醒。用量仅含模型已回报的部分。
          </p>
        )}
        <p className="note">
          模型回报　
          {usage?.prompt_tokens != null
            ? '输入 ' + fmt(usage.prompt_tokens) + ' · 输出 ' + fmt(usage.completion_tokens || 0)
            : '服务未提供用量'}
        </p>
      </div>
      <Sources data={data.research} />
      <div className="layers">
        {data.layers.map((l, i) => (
          <details key={i}>
            <summary>
              <span>
                P{l.priority}　{l.name}
              </span>
              <b>
                {l.original_tokens > l.tokens ? '已裁剪 · ' : ''}
                {fmt(l.tokens)} · {Math.round((l.tokens / Math.max(1, data.input_estimate)) * 100)}%
              </b>
              <i>
                <u style={{ width: Math.min(100, (l.tokens / data.input_estimate) * 100) + '%' }} />
              </i>
            </summary>
            <pre>{l.content || '无内容'}</pre>
          </details>
        ))}
      </div>
      <div>
        <h3 className="ribbon">命中词条 · {data.hits.length}</h3>
        <div className="row wrapRow mt-3">
          {data.hits.map((h) => (
            <span className="badge" key={h.id}>
              {h.name} · {h.reason}
            </span>
          ))}
        </div>
      </div>
      {data.messages.map((m, i) => (
        <details key={i} className="panel">
          <summary>实际请求 · {m.role}</summary>
          <pre>{m.content}</pre>
        </details>
      ))}
    </div>
  )
}
