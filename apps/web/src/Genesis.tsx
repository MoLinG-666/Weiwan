import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, ArrowRight, RefreshCw, BookOpen, Square } from 'lucide-react'
import { Genesis as Schema, Preferences, type Genesis, type Workspace } from '@weiwan/shared'
import { go, post, msg, useApp, notify } from './api'
import { Button, Field, Header, Notice, submit } from './ui'
import { Sources } from './Research'
import { Cover } from './Cover'
import './genesis.css'
import { seedKey, undoKey } from './ideas'
import { DraftTitle, IdeaSheet } from './IdeaSheet'
import { Tags, BeatFields } from './Fields'
const draftKey = 'weiwan.genesis.draft',
  prefsKey = 'weiwan.genesis.prefs'
const remember = <T,>(name: string, def: T): T => {
  try {
    return JSON.parse(sessionStorage.getItem(name) || 'null') ?? def
  } catch {
    return def
  }
}
function DraftEditor({ draft: d, change }: { draft: Genesis; change: (d: Genesis) => void }) {
  const names = [
    ['initial_characters', '初始人物'],
    ['world_rules', '世界规则'],
  ] as const
  const v = d.first_volume
  return (
    <div className="stack">
      <Sources data={(d as Genesis & { research?: unknown }).research} />
      <Field label="书名">
        <input value={d.title} onChange={(e) => change({ ...d, title: e.target.value })} />
      </Field>
      {!!d.title_candidates.length && (
        <div className="row wrapRow">
          <span className="muted">备选书名</span>
          {d.title_candidates.map((t, i) => (
            <button
              type="button"
              className="chip"
              key={i}
              onClick={() =>
                change({
                  ...d,
                  title: t,
                  title_candidates: d.title_candidates.map((x, n) => (n === i ? d.title : x)),
                })
              }
            >
              {t}
            </button>
          ))}
        </div>
      )}
      <Field label="作品简介">
        <textarea rows={5} value={d.synopsis} onChange={(e) => change({ ...d, synopsis: e.target.value })} />
      </Field>
      <div className="draftOutline">
        <h3 className="ribbon">人物与大纲</h3>
        <p className="note">下方包含未来剧情，展开后可逐项修改。</p>
      </div>
      {names.map(([key, title]) => (
        <details key={key} className="panel">
          <summary>
            {title}
            <span>{d[key].length} 项</span>
          </summary>
          {d[key].map((card, i) => {
            function edit(x: Partial<typeof card>) {
              change({ ...d, [key]: d[key].map((c, n) => (i === n ? { ...c, ...x } : c)) })
            }
            return (
              <div className="stack groupBlock" key={i}>
                <div className="formGrid">
                  <Field label="名称">
                    <input value={card.name} onChange={(e) => edit({ name: e.target.value })} />
                  </Field>
                  <Tags label="别名" values={card.aliases} change={(a) => edit({ aliases: a })} />
                </div>
                <Field label="静态设定">
                  <textarea
                    rows={3}
                    value={card.static_profile}
                    onChange={(e) => edit({ static_profile: e.target.value })}
                  />
                </Field>
                <Field label="动态状态">
                  <textarea
                    rows={2}
                    value={card.dynamic_state}
                    onChange={(e) => edit({ dynamic_state: e.target.value })}
                  />
                </Field>
                <Tags label="触发词" values={card.keywords} change={(a) => edit({ keywords: a })} />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={card.always_include}
                    onChange={(e) => edit({ always_include: e.target.checked })}
                  />
                  每章纳入设定
                </label>
              </div>
            )
          })}
        </details>
      ))}
      <details className="panel">
        <summary>全书总纲与第一卷</summary>
        <div className="stack">
          <Field label="全书总纲">
            <textarea
              rows={8}
              value={d.master_outline}
              onChange={(e) => change({ ...d, master_outline: e.target.value })}
            />
          </Field>
          <div className="formGrid">
            <Field label="第一卷卷名">
              <input
                value={v.title}
                onChange={(e) => change({ ...d, first_volume: { ...v, title: e.target.value } })}
              />
            </Field>
            <Field label="第一卷截至第几章">
              <input
                type="number"
                min={3}
                max={500}
                value={v.end_chapter || ''}
                onChange={(e) => change({ ...d, first_volume: { ...v, end_chapter: +e.target.value } })}
              />
            </Field>
          </div>
          <Field label="卷纲">
            <textarea
              rows={6}
              value={v.outline}
              onChange={(e) => change({ ...d, first_volume: { ...v, outline: e.target.value } })}
            />
          </Field>
        </div>
      </details>
      {d.initial_chapters.map((b, i) => (
        <details key={i} className="panel">
          <summary>
            第 {i + 1} 章 · {b.chapter_title}
          </summary>
          <BeatFields
            beat={b}
            change={(v) =>
              change({ ...d, initial_chapters: d.initial_chapters.map((x, n) => (i === n ? v : x)) })
            }
          />
        </details>
      ))}
    </div>
  )
}
export function NewBook() {
  const [pref, setPref] = useState<Preferences>(() => ({
    ...remember(prefsKey, Preferences.parse({ user_premise: '未命名' })),
    user_premise: sessionStorage.getItem(seedKey) || '',
  }))
  const [draft, setDraft] = useState<Genesis | undefined>(() => remember(draftKey, undefined))
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [elapsed, setElapsed] = useState(0)
  const ctrl = useRef<AbortController>()
  const profiles = useApp((s) => s.profiles),
    planner = profiles.find((p) => p.defaults.includes('planner'))
  function change(v: Partial<Preferences>) {
    const x = { ...pref, ...v }
    setPref(x)
    sessionStorage.setItem(prefsKey, JSON.stringify(x))
    sessionStorage.setItem(seedKey, x.user_premise)
  }
  function saveDraft(d?: Genesis) {
    setDraft(d)
    if (d) sessionStorage.setItem(draftKey, JSON.stringify(d))
    else sessionStorage.removeItem(draftKey)
  }
  useEffect(() => {
    document.title = '灵感开书 · 未完书局'
    if (sessionStorage.getItem(seedKey) === null) sessionStorage.setItem(seedKey, '')
    return () => ctrl.current?.abort()
  }, [])
  useEffect(() => {
    if (busy !== 'plan') return
    const timer = setInterval(() => setElapsed((t) => t + 1), 1000)
    return () => clearInterval(timer)
  }, [busy])
  async function plan() {
    if (!planner) {
      go('settings')
      return
    }
    const check = Preferences.safeParse(pref)
    if (!check.success) {
      setError('请输入创作灵感，并检查单章字数等选项')
      return
    }
    if (busy) return
    setBusy('plan')
    setError('')
    setElapsed(0)
    window.scrollTo(0, 0)
    const controller = new AbortController()
    ctrl.current = controller
    try {
      const d = await post<Genesis>('/books/genesis', check.data, controller.signal)
      if (!controller.signal.aborted) saveDraft(d)
    } catch (e) {
      if (!controller.signal.aborted) setError(msg(e))
    } finally {
      setBusy('')
    }
  }
  async function confirm(start: boolean) {
    const c = Schema.safeParse(draft)
    if (!c.success) {
      setError('有内容尚未填写完整 · ' + c.error.issues[0].path.join('.') + ' ' + c.error.issues[0].message)
      return
    }
    setBusy('confirm')
    setError('')
    try {
      const w = await post<Workspace>('/books/genesis/confirm', { preferences: pref, draft: c.data })
      for (const key of [seedKey, prefsKey, draftKey, undoKey]) sessionStorage.removeItem(key)
      notify('《' + w.book.title + '》已加入书架')
      go('book/' + w.book.id + (start ? '/start' : ''))
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy('')
    }
  }
  return (
    <div className={!draft && busy !== 'plan' ? 'draftDesk' : undefined}>
      <Header back="灵感开书" />
      <main className={busy === 'plan' ? 'narrow genesis planPage' : 'narrow genesis'}>
        {busy === 'plan' ? (
          <section className="planning" aria-labelledby="planningTitle">
            <div className="planArt">
              <picture>
                <source media="(prefers-reduced-motion: reduce)" srcSet="/inkling.webp" />
                <img src="/writing.webp" width={800} height={488} alt="" />
              </picture>
              <h1 id="planningTitle" role="status">
                故事构思中
                <span aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              </h1>
              <div className="planClock">
                <span>{planner?.model_name}</span>
                <time dateTime={'PT' + elapsed + 'S'}>
                  {Math.floor(elapsed / 60)
                    .toString()
                    .padStart(2, '0')}
                  :{(elapsed % 60).toString().padStart(2, '0')}
                </time>
              </div>
            </div>
            <div className="planNotes">
              <div className="planPaper leaf">
                <h2>故事灵感</h2>
                <blockquote tabIndex={0}>{pref.user_premise}</blockquote>
              </div>
              <p>
                {planner?.web_search && planner.web_search !== 'off'
                  ? '编剧会按需查资料，拟定书名、人物和前三章大纲。'
                  : '编剧正在拟定书名、人物和前三章大纲。'}
              </p>
              <div className="planActions">
                <Button onClick={() => ctrl.current?.abort()}>
                  <Square />
                  停止构思
                </Button>
                <small>停止后保留灵感</small>
              </div>
            </div>
          </section>
        ) : (
          <form
            className={draft ? 'draftForm' : 'ideaForm'}
            onSubmit={submit(() => {
              if (draft) void confirm(true)
              else void plan()
            })}
          >
            {draft ? (
              <div className="pageHead previewHead">
                <Cover book={{ title: draft.title || '未命名', genre: pref.genre }} />
                <div>
                  <h1 className="inkTitle">开书方案</h1>
                  <p>
                    {draft.initial_characters.length} 位人物 · {draft.world_rules.length} 条规则 ·{' '}
                    {draft.initial_chapters.length} 章草纲
                  </p>
                  <small>确认方案后再写第一章。</small>
                </div>
              </div>
            ) : (
              <DraftTitle />
            )}
            <div className={'paper stack ' + (draft ? 'editingDraft' : 'ideaPaper')}>
              {draft ? (
                <DraftEditor draft={draft} change={saveDraft} />
              ) : (
                <IdeaSheet pref={pref} change={change} plan={plan} />
              )}
              <Notice text={error} />
              <div className="formActions">
                {draft ? (
                  <>
                    <Button
                      className="quiet"
                      disabled={!!busy}
                      onClick={() => {
                        saveDraft()
                        setError('')
                      }}
                    >
                      <ArrowLeft />
                      修改灵感
                    </Button>
                    <Button disabled={!!busy} onClick={() => void plan()}>
                      <RefreshCw />
                      重新构思
                    </Button>
                    <div className="flex-1" />
                    <Button disabled={!!busy} onClick={() => void confirm(false)}>
                      先存入书架
                    </Button>
                    <Button type="submit" className="primary" busy={!!busy}>
                      <BookOpen />
                      开写第一章
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="note plannerNote">
                      {planner ? (
                        <>
                          灵感和偏好将发给 <b>{planner.model_name}</b>
                          {planner.web_search && planner.web_search !== 'off' && (
                            <> · 已开启联网查证，可另起一行写「查资料：关键词」</>
                          )}
                        </>
                      ) : (
                        '首次开书，请先连接编剧模型'
                      )}
                    </p>
                    {planner ? (
                      <Button type="submit" className="primary">
                        生成开书方案
                        <ArrowRight />
                      </Button>
                    ) : (
                      <Button type="button" className="primary" onClick={() => go('settings')}>
                        前往设置
                        <ArrowRight />
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  )
}
