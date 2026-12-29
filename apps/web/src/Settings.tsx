import { StudioEntry } from './Studio'
import { KeyField, ModelTools } from './ModelTools'
import {
  tokenLimits,
  maxOutput,
  effortTitle,
  searchNames,
  thinkingProtocol,
  effortOptions,
} from '@weiwan/shared'
import { Choice } from './Choice'
import { DataPage } from './Transfer'
import { useState, useEffect, useRef } from 'react'
import { Role, roleNames, ModelInput, type Profile, type Template, splitTags } from '@weiwan/shared'
import {
  Plus,
  Feather,
  NotebookPen,
  BookPlus,
  ScrollText,
  Archive,
  GitFork,
  Milestone,
  BookCopy,
  FilePenLine,
  BookOpen,
  ArrowRight,
  Radio,
  Settings2,
  PenLine,
  Database,
  Check,
  Trash2,
  Edit3,
  RotateCcw,
  ChevronRight,
  LockKeyhole,
  ArrowLeft,
} from 'lucide-react'
import { Header, Modal, Woodcut, Field, Button, IconBtn, Notice, Toggle, Ask, submit, Loading } from './ui'
import './settings.css'
import { seedKey } from './ideas'
import { useApp, go, del, request, post, put, msg, notify, report } from './api'
const panels = [
  ['models', '模型连接', Settings2],
  ['style', '创作文风', PenLine],
  ['data', '数据管理', Database],
] as const
type StyleDrafts = { words?: string; selected?: string; text: Map<string, string> }
export function Settings({ tab }: { tab: string }) {
  const drafts = useRef<StyleDrafts>({ text: new Map() })
  const book = new URLSearchParams(location.hash.split('?')[1] || '').get('book')
  tab = tab.split('?')[0] || 'models'
  const suffix = book && /^[a-f0-9-]{36}$/.test(book) ? '?book=' + book : ''
  useEffect(() => {
    document.title = '设置 · 未完书局'
  }, [])
  return (
    <>
      <Header back="设置" />
      <main className="wrap settingsPage">
        <aside>
          <h1>设置</h1>
          <nav>
            {panels.map(([id, n, I]) => (
              <a
                key={id}
                className={tab === id ? 'on' : ''}
                aria-current={tab === id ? 'page' : undefined}
                href={'#/settings/' + id + suffix}
              >
                <I />
                {n}
                <ChevronRight />
              </a>
            ))}
          </nav>
          {suffix && (
            <Button className="returnToStory" onClick={() => go('book/' + book)}>
              <BookOpen />
              返回阅读
              <ArrowRight />
            </Button>
          )}
          {!suffix && sessionStorage.getItem(seedKey) !== null && (
            <Button className="quiet" onClick={() => go('new')}>
              <ArrowLeft />
              返回开书向导
            </Button>
          )}
        </aside>
        <section className={'settingsContent section-' + tab}>
          {tab === 'models' ? (
            <Profiles />
          ) : tab === 'style' ? (
            <Style drafts={drafts.current} />
          ) : (
            <DataPage />
          )}
        </section>
      </main>
    </>
  )
}
const assignments = ['撰写正文、续写与局部改写', '构思世界、大纲与剧情走向', '整理记忆、设定与伏笔']
const providers = [
  ['OpenAI', 'https://api.openai.com/v1'],
  ['DeepSeek', 'https://api.deepseek.com/v1'],
  ['Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  ['Ollama', 'http://127.0.0.1:11434/v1'],
  ['LM Studio', 'http://127.0.0.1:1234/v1'],
]
function Profiles() {
  const profiles = useApp((s) => s.profiles),
    refresh = useApp((s) => s.refresh),
    loading = useApp((s) => s.loading)
  const filled = Role.options.filter((r) => profiles.some((p) => p.defaults.includes(r))).length
  const [editing, setEditing] = useState<Profile | 'new'>(),
    [remove, setRemove] = useState<Profile>(),
    [testing, setTest] = useState(''),
    [tests, setTests] = useState<Record<string, { ok: boolean; text: string }>>({})
  async function test(p: Profile) {
    setTest(p.id)
    try {
      const d = await post<{ ms: number; reply: string }>('/llm-profiles/' + p.id + '/test')
      setTests((t) => ({ ...t, [p.id]: { ok: true, text: '连接成功 · ' + d.ms + ' ms' } }))
    } catch (e) {
      setTests((t) => ({ ...t, [p.id]: { ok: false, text: msg(e) } }))
    } finally {
      setTest('')
    }
  }
  async function bind(id: string, role: Role) {
    try {
      await post('/llm-profiles/' + id + '/bind', { roles: [role] })
      await refresh()
      notify('已切换' + roleNames[role] + '模型')
    } catch (e) {
      report(e)
    }
  }
  return (
    <>
      <div className="pageHead settingIntro">
        <div>
          <h2 className="inkTitle">模型连接</h2>
          <p>{profiles.length ? '为每个角色选一位搭档。' : '开书前，先选好创作模型。'}</p>
        </div>
        <img src="/radio.webp" alt="" width={900} height={565} draggable={false} />
      </div>
      {!loading && !profiles.length && (
        <section className="modelIntro leaf">
          <div>
            <h3>第一次连接</h3>
            <p>一个模型就能兼任三个角色。支持兼容 OpenAI 的接口，离线试读无需配置。</p>
          </div>
          <Button className="primary" onClick={() => setEditing('new')}>
            <Plus />
            添加模型
          </Button>
        </section>
      )}
      <StudioEntry />
      <div className="paper stack assignment">
        <div className="titleRow">
          <h3 className="ribbon">创作分工</h3>
          {!!profiles.length && <span className="badge">已绑定 {filled} / 3</span>}
        </div>
        {Role.options.map((r, i) =>
          !profiles.length ? (
            <div key={r} className="emptyRole">
              <Woodcut name={i === 0 ? 'pen' : i === 1 ? 'books' : 'archive'} />
              <div>
                <b>{roleNames[r]}</b>
                <small>{assignments[i]}</small>
              </div>
            </div>
          ) : (
            <div className="role" key={r}>
              <Woodcut name={i === 0 ? 'pen' : i === 1 ? 'books' : 'archive'} />
              <div>
                <b>{roleNames[r]}</b>
                <small>{assignments[i]}</small>
              </div>
              <Choice
                name={roleNames[r] + '模型'}
                value={profiles.find((p) => p.defaults.includes(r))?.id || ''}
                placeholder="尚未配置"
                pick={(id) => void bind(id, r)}
                plate={i === 0 ? 'pen' : i === 1 ? 'books' : 'archive'}
                items={profiles
                  .filter((p) => p.roles.includes(r))
                  .map((p) => ({ value: p.id, label: p.name, note: p.model_name, icon: <Radio /> }))}
              />
            </div>
          ),
        )}
      </div>
      {!!profiles.length && (
        <div className="titleRow">
          <h3 className="ribbon">已添加的模型</h3>
          <Button className="primary" onClick={() => setEditing('new')}>
            <Plus />
            添加模型
          </Button>
        </div>
      )}
      {loading ? (
        <Loading />
      ) : profiles.length ? (
        profiles.map((p) => (
          <div key={p.id} className="paper profile stack">
            <div className="titleRow">
              <div className="min-w-0">
                <h3>{p.name}</h3>
                <p>{p.model_name}</p>
              </div>
              {!p.environment && (
                <div className="row">
                  <IconBtn label="编辑模型" onClick={() => setEditing(p)}>
                    <Edit3 />
                  </IconBtn>
                  <IconBtn label="删除模型" onClick={() => setRemove(p)}>
                    <Trash2 />
                  </IconBtn>
                </div>
              )}
            </div>
            <div className="note break-all">
              {p.base_url} · {p.has_key ? '密钥已配置' : '无需密钥'}
              {p.environment ? ' · 由本机环境提供' : ''}
            </div>
            <p className="modelSummary">
              思考 ·{' '}
              {effortTitle(
                p.reasoning_effort,
                thinkingProtocol(p.base_url, p.model_name, p.reasoning_protocol),
              )}
              　联网 · {searchNames[p.web_search] || '关闭'}
            </p>
            <div className="row wrapRow">
              {p.defaults.map((r) => (
                <span className="badge" key={r}>
                  <Check size={13} />
                  {roleNames[r]}
                </span>
              ))}
              <div className="flex-1" />
              <Button disabled={!!testing} busy={testing === p.id} onClick={() => void test(p)}>
                <Radio />
                测试连通性
              </Button>
            </div>
            {tests[p.id] &&
              (tests[p.id].ok ? (
                <p className="success">{tests[p.id].text}</p>
              ) : (
                <Notice text={tests[p.id].text} />
              ))}
          </div>
        ))
      ) : null}
      <p className="note row mt-4 safetyNote">
        <LockKeyhole size={15} />
        本地保存的密钥不会显示在前端或随书籍导出。
      </p>
      {editing && (
        <ProfileForm
          profile={editing === 'new' ? undefined : editing}
          close={() => setEditing(undefined)}
          saved={() => {
            setEditing(undefined)
            setTests({})
            void refresh()
            notify('模型配置已保存')
          }}
        />
      )}
      {remove && (
        <Ask
          title="删除模型配置？"
          close={() => setRemove(undefined)}
          accept={() =>
            void del('/llm-profiles/' + remove.id)
              .then(() => {
                setRemove(undefined)
                return refresh()
              })
              .catch(report)
          }
        >
          将删除「{remove.name}」及本地保存的密钥。请检查相关角色的绑定。
        </Ask>
      )}
    </>
  )
}
function ProfileForm({
  profile: p,
  close,
  saved,
}: {
  profile?: Profile
  close: () => void
  saved: () => void
}) {
  const [d, set] = useState<ModelInput>(
    p
      ? { ...p }
      : {
          name: '',
          base_url: '',
          model_name: '',
          roles: Role.options,
          temperature: 0.8,
          top_p: 1,
          max_tokens: 8192,
          context_limit: 32768,
          json_mode: true,
          reasoning_effort: 'auto',
          reasoning_protocol: 'auto',
          web_search: 'off',
        },
  )
  const remaining = d.context_limit - d.max_tokens
  const suggested = Math.floor((d.context_limit * 9) / 10)
  const validContext =
    Number.isInteger(d.context_limit) &&
    d.context_limit >= tokenLimits.minContext &&
    d.context_limit <= tokenLimits.maxContext
  const validOutput =
    Number.isInteger(d.max_tokens) && d.max_tokens >= tokenLimits.minOutput && d.max_tokens <= maxOutput
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const ctrl = useRef<AbortController>()
  const [testing, wait] = useState(false),
    [result, show] = useState('')
  useEffect(() => () => ctrl.current?.abort(), [])
  function edit(fields: Partial<ModelInput>) {
    ctrl.current?.abort()
    setError('')
    show('')
    set((x) => {
      const next = { ...x, ...fields }
      const protocol = thinkingProtocol(next.base_url, next.model_name, next.reasoning_protocol)
      if (!effortOptions(protocol).includes(next.reasoning_effort)) next.reasoning_effort = 'auto'
      return next
    })
  }
  function value() {
    const parsed = ModelInput.safeParse(d)
    if (parsed.success) return parsed.data
    const issue = parsed.error.issues[0]
    const names: Record<string, string> = {
      base_url: '接口地址',
      name: '配置名称',
      model_name: '模型 ID',
      roles: '绑定职责',
      api_key: '密钥',
      search_keys: '搜索密钥',
      web_search: '联网查资料',
      reasoning_effort: '思考强度',
      temperature: '温度',
      max_tokens: '最大输出',
      context_limit: '上下文窗口',
    }
    setError((names[issue.path[0]] || '生成参数') + ' · ' + issue.message)
  }
  async function test() {
    const input = value()
    if (!input) return
    const controller = new AbortController()
    ctrl.current = controller
    setError('')
    show('')
    wait(true)
    try {
      const data = await post<{ ms: number }>(
        '/llm-profiles/test',
        { input, profile_id: p?.id },
        controller.signal,
      )
      if (!controller.signal.aborted) show('连接成功 · ' + data.ms + ' ms，尚未保存')
    } catch (e) {
      if (!controller.signal.aborted) setError(msg(e))
    } finally {
      wait(false)
    }
  }
  async function save() {
    const input = value()
    if (!input) return
    setBusy(true)
    try {
      await (p ? put('/llm-profiles/' + p.id, input) : post('/llm-profiles', input))
      saved()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={p ? '编辑模型' : '添加模型'}
      plate="lamp"
      close={close}
      large
      footer={
        <>
          {(error || result) && (
            <div className="formFeedback">
              {error ? (
                <Notice text={error} />
              ) : (
                <span className="success" role="status">
                  <Check size={16} />
                  {result}
                </span>
              )}
            </div>
          )}
          <div className="modelActions">
            <Button className="quiet" disabled={busy} onClick={close}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => (testing ? ctrl.current?.abort() : void test())}>
              <Radio />
              {testing ? '停止测试' : '测试连接'}
            </Button>
            <Button type="submit" form="model" className="primary" disabled={testing} busy={busy}>
              保存并绑定
            </Button>
          </div>
        </>
      }
    >
      <form
        id="model"
        onSubmit={submit(() => {
          if (!busy && !testing) void save()
        })}
        className="stack"
      >
        <div className="presets">
          <b className="ribbon">快速填入接口</b>
          <div className="row wrapRow">
            {providers.map(([n, url]) => (
              <button
                type="button"
                key={n}
                className={'chip ' + (d.base_url === url ? 'active' : '')}
                aria-pressed={d.base_url === url}
                onClick={() => {
                  const name = !d.name || providers.some(([x]) => x === d.name) ? n : d.name
                  if (url === d.base_url) edit({ name })
                  else {
                    edit({ base_url: url, name, api_key: undefined })
                  }
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="formGrid">
          <Field label="配置名称">
            <input
              required
              autoComplete="off"
              placeholder="例如 我的本地模型"
              value={d.name}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </Field>
          <Field label="模型 ID">
            <input
              required
              placeholder="填写服务商提供的模型名"
              value={d.model_name}
              onChange={(e) => edit({ model_name: e.target.value })}
            />
          </Field>
        </div>
        <Field label="接口地址 · Base URL">
          <input
            required
            type="url"
            placeholder="https://api.openai.com/v1"
            autoComplete="off"
            value={d.base_url}
            onChange={(e) => {
              edit({ base_url: e.target.value, api_key: undefined })
            }}
          />
        </Field>
        {/^(https?:\/\/)(127\.0\.0\.1|localhost)(:|\/|$)/i.test(d.base_url) && (
          <p className="note localHint">
            本机地址指当前设备。手机连接电脑上的模型时，请填写电脑可访问的局域网地址。
          </p>
        )}
        <KeyField
          key={d.base_url}
          label="API Key"
          saved={p?.has_key}
          value={d.api_key}
          change={(api_key) => edit({ api_key })}
          hint={
            p?.has_key
              ? p.base_url === d.base_url
                ? '留空沿用原密钥'
                : '换地址后需重填或清除'
              : '本地接口可留空'
          }
        />
        {p?.has_key && (
          <label className="check">
            <input
              type="checkbox"
              checked={d.api_key === ''}
              onChange={(e) => edit({ api_key: e.target.checked ? '' : undefined })}
            />
            清除原密钥
          </label>
        )}
        <div className="stack smallGap">
          <b className="ribbon">绑定职责</b>
          <div className="row wrapRow">
            {Role.options.map((r) => (
              <label className="check" key={r}>
                <input
                  type="checkbox"
                  checked={d.roles.includes(r)}
                  onChange={(e) =>
                    edit({ roles: e.target.checked ? [...d.roles, r] : d.roles.filter((a) => a !== r) })
                  }
                />
                {roleNames[r]}
              </label>
            ))}
          </div>
        </div>
        <ModelTools data={d} profile={p} edit={edit} />
        <details className="panel">
          <summary>生成参数</summary>
          <div className="formGrid">
            {(
              [
                ['temperature', '温度', 0, 2, 0.05],
                ['top_p', 'Top P', 0.01, 1, 0.01],
                ['context_limit', '上下文窗口 Tokens', tokenLimits.minContext, tokenLimits.maxContext, 1],
                ['max_tokens', '最大输出 Tokens', tokenLimits.minOutput, maxOutput, 1],
              ] as const
            ).map(([k, label, min, max, step]) => (
              <Field key={k} label={label}>
                <input
                  type="number"
                  inputMode={step === 1 ? 'numeric' : 'decimal'}
                  value={d[k]}
                  min={min}
                  max={max}
                  step={step}
                  onChange={(e) => edit({ [k]: +e.target.value })}
                />
              </Field>
            ))}
          </div>
          <div className="tokenBudget">
            <div className="row wrapRow">
              <span role="status">
                {!validContext ? (
                  '请填写有效的上下文窗口'
                ) : !validOutput ? (
                  '请填写有效的最大输出'
                ) : remaining < tokenLimits.minInput ? (
                  '请为输入至少留出 ' + tokenLimits.minInput + ' 个 Token'
                ) : (
                  <>
                    输入余量 <strong>{remaining.toLocaleString('zh-CN')}</strong> Tokens
                  </>
                )}
              </span>
              {validContext && d.context_limit - suggested >= tokenLimits.minInput && (
                <button className="chip" type="button" onClick={() => edit({ max_tokens: suggested })}>
                  按窗口的 90% 填入
                </button>
              )}
            </div>
            <p className="note">请按模型的单次输出上限填写。给输出留得越多，能带入的前文就越少。</p>
          </div>
          <div className="titleRow">
            <span>请求 JSON 模式</span>
            <Toggle
              label="请求 JSON 模式"
              checked={d.json_mode}
              onChange={(json_mode) => edit({ json_mode })}
            />
          </div>
        </details>
        <p className="note">
          测试连接会向当前模型发送一条短消息，可能计费。试查只请求搜索服务。保存后才会改变创作分工。
        </p>
      </form>
    </Modal>
  )
}
const templateNotes: Record<string, [typeof Feather, string]> = {
  genesis: [BookPlus, '书名、人物和世界规则'],
  beat_sheet: [NotebookPen, '拆分本章场景与情节节拍'],
  writer_system: [Feather, '每次写作都遵守的规则'],
  writer_user: [ScrollText, '本章的前情、人物与细纲'],
  archivist: [Archive, '提取本章摘要和人物变化'],
  rewrite: [FilePenLine, '按你的意见修改选中的段落'],
  options: [GitFork, '设计章末三种可能的走向'],
  rolling: [BookCopy, '接续卷纲，铺排后面的章节'],
  digest: [Milestone, '把多章经历整理成大事记'],
}
function Style({ drafts }: { drafts: StyleDrafts }) {
  const [templates, set] = useState<Template[]>([]),
    [index, select] = useState(0),
    [text, edit] = useState(''),
    [words, setWords] = useState(drafts.words ?? ''),
    [wordsReady, ready] = useState(false),
    [saving, wait] = useState(false),
    [reset, ask] = useState(false)
  useEffect(() => {
    void request<Template[]>('/prompt-templates')
      .then((a) => {
        set(a)
        const i = Math.max(
          0,
          a.findIndex((x) => x.template_key === drafts.selected),
        )
        select(i)
        edit(drafts.text.get(a[i].template_key) ?? a[i].content)
      })
      .catch(report)
    void request<{ banned_phrases: string[] }>('/settings')
      .then((x) => {
        setWords(drafts.words ?? x.banned_phrases.join('、'))
        ready(true)
      })
      .catch(report)
  }, [])
  const t = templates[index]
  const phrases = [...new Set(splitTags(words))]
  async function save(restore = false) {
    wait(true)
    try {
      const all = await request<Template[]>('/prompt-templates', restore ? 'POST' : 'PUT', {
        template_key: t.template_key,
        content: text,
      })
      drafts.text.delete(t.template_key)
      set(all)
      edit(all[index].content)
      notify(restore ? '已恢复默认' : '模板已保存')
    } catch (e) {
      report(e)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="pageHead settingIntro">
        <div>
          <h2 className="inkTitle">创作文风</h2>
          <p>为整座书架定下写作习惯。</p>
        </div>
        <Woodcut name="pen" />
      </div>
      <div className="paper stack diction">
        <Field label="额外禁用套话" hint="用顿号或换行分隔">
          <textarea
            rows={3}
            placeholder="填入你不想再读到的句子…"
            disabled={!wordsReady}
            value={words}
            onChange={(e) => {
              setWords(e.target.value)
              drafts.words = e.target.value
            }}
          />
        </Field>
        <div className="titleRow">
          <small>
            {phrases.length} 条{drafts.words !== undefined ? ' · 未保存' : ''}
          </small>
          <Button
            disabled={!wordsReady}
            onClick={() =>
              void put('/settings', { banned_phrases: phrases })
                .then(() => {
                  if (drafts.words === words) {
                    delete drafts.words
                    setWords(phrases.join('、'))
                  }
                  notify('已保存禁用词')
                })
                .catch(report)
            }
          >
            保存词表
          </Button>
        </div>
      </div>
      {t && (
        <div className="paper stack mt-5">
          <div className="field">
            <span>
              创作提示词<small>共 {templates.length} 份</small>
            </span>
            <Choice
              name="创作提示词"
              plate="pen"
              disabled={saving}
              value={t.template_key}
              pick={(key) => {
                const i = templates.findIndex((x) => x.template_key === key)
                if (i < 0) return
                select(i)
                drafts.selected = key
                edit(drafts.text.get(key) ?? templates[i].content)
              }}
              items={templates.map((x) => {
                const [Icon, note] = templateNotes[x.template_key] ?? [Feather, '']
                return {
                  value: x.template_key,
                  label: x.name,
                  note,
                  icon: <Icon />,
                  tag: drafts.text.has(x.template_key) ? '未保存' : x.is_custom ? '已自定义' : '',
                }
              })}
            />
          </div>
          <p className="note">请保留双花括号中的变量和结构化输出字段。</p>
          <textarea
            className="code"
            value={text}
            aria-label="模板内容"
            rows={12}
            disabled={saving}
            onChange={(e) => {
              const value = e.target.value
              if (value === t.content) drafts.text.delete(t.template_key)
              else drafts.text.set(t.template_key, value)
              edit(value)
            }}
          />
          <div className="titleRow">
            <Button className="quiet" disabled={saving} onClick={() => ask(true)}>
              <RotateCcw />
              恢复默认
            </Button>
            <Button
              className="primary"
              busy={saving}
              disabled={!text.trim() || text === t.content}
              onClick={() => void save()}
            >
              保存模板
            </Button>
          </div>
        </div>
      )}
      {reset && (
        <Ask
          title="恢复默认模板？"
          danger={false}
          label="恢复默认"
          accept={() => {
            ask(false)
            void save(true)
          }}
          close={() => ask(false)}
        >
          当前「{t.name}」的自定义内容将被替换。
        </Ask>
      )}
    </>
  )
}
