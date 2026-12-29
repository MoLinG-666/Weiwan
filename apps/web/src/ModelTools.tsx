import { useEffect, useState, useRef, useId } from 'react'
import {
  Globe2,
  BookOpen,
  Lightbulb,
  Eye,
  EyeOff,
  Search,
  Brain,
  BookText,
  Library,
  GraduationCap,
  ScrollText,
  Unplug,
  Languages,
} from 'lucide-react'
import {
  type ModelInput,
  type Profile,
  type Research,
  deepSeekOrigin,
  effortTitle,
  thinkingProtocol,
  effortOptions,
  searchNames,
  searchProvider,
  SearchEngine,
  providerNames,
  type SearchProvider,
} from '@weiwan/shared'
import { Button, Field, Notice, IconBtn, Woodcut } from './ui'
import { Choice } from './Choice'
import { post, msg } from './api'
import { Sources } from './Research'

export function KeyField({
  label,
  hint,
  value,
  saved,
  change,
  search = false,
}: {
  label: string
  hint?: string
  value?: string
  saved?: boolean
  change: (value?: string) => void
  search?: boolean
}) {
  const id = useId()
  const [visible, reveal] = useState(false)
  return (
    <div className="field credential">
      <span>
        <label htmlFor={id}>{label}</label>
        {hint && <small id={id + '-hint'}>{hint}</small>}
      </span>
      <div className="keyControl">
        <input
          id={id}
          aria-describedby={hint ? id + '-hint' : undefined}
          type={visible ? 'text' : 'password'}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="new-password"
          value={value ?? ''}
          placeholder={saved ? '已保存，输入可替换' : search ? '填写' + label : 'sk-…'}
          onChange={(e) => change(e.target.value.trim() ? e.target.value : undefined)}
        />
        <IconBtn
          label={(visible ? '隐藏' : '显示') + (search ? '搜索密钥' : '密钥')}
          onClick={() => reveal(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </IconBtn>
      </div>
    </div>
  )
}

const protocolNames = { standard: '通用协议', deepseek: 'DeepSeek', qwen: '通义千问' }
const explain = {
  auto: '不额外指定，沿用服务的默认行为。',
  none: '请求关闭推理，取决于所选模型是否支持。',
  minimal: '尽量缩短思考时间。',
  low: '适合轻量修改或简单整理。',
  medium: '兼顾响应速度和情节推演。',
  high: '适合章纲、人物动机和伏笔安排。',
  xhigh: '仅部分模型支持，等待时间可能更长。',
  max: '适合复杂推演，可能消耗更多输出额度。',
}
const descriptions: Record<SearchEngine, string> = {
  off: '写作时不发送查询词',
  wiki: '查人物、地理与历史背景',
  wikidata: '核对地名、人名和别称',
  wikisource: '找古籍、史料和原文片段',
  crossref: '查学术文献与出版信息',
  bocha: '中文网页、新闻与时事',
  zhipu: '中文互联网综合检索',
  sogou: '通过智谱查询搜狗网页',
  quark: '通过智谱查询夸克网页',
  deepseek: '查网页资料与近期事件',
  tavily: '通用网页检索，免密钥有限额',
  brave: '多语言网页与资料片段',
  exa: '按语义寻找相关网页',
}
const symbols = {
  off: Unplug,
  wiki: BookOpen,
  wikisource: ScrollText,
  wikidata: Library,
  crossref: GraduationCap,
  tavily: Search,
  bocha: BookText,
  zhipu: Globe2,
  sogou: Search,
  quark: Search,
  deepseek: Globe2,
  brave: Languages,
  exa: BookText,
}
const filters = [
  {
    label: '免密钥',
    values: SearchEngine.options.filter((v) => v !== 'off' && (!searchProvider(v) || v === 'tavily')),
  },
  { label: '搜网页', values: SearchEngine.options.filter(searchProvider) },
  { label: '查文献', values: ['wikisource', 'crossref'] },
]
type Props = {
  data: ModelInput
  profile?: Profile
  edit: (fields: Partial<ModelInput>) => void
}
export function ModelTools({ data: d, profile, edit }: Props) {
  const protocol = thinkingProtocol(d.base_url, d.model_name, d.reasoning_protocol)
  const detect = thinkingProtocol(d.base_url, d.model_name)
  const [query, change] = useState('京杭大运河')
  const [result, display] = useState<Research>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const provider = searchProvider(d.web_search)
  const official = deepSeekOrigin(d.base_url)
  const label = provider
    ? providerNames[provider] + (/^[A-Z]/.test(providerNames[provider]) ? ' ' : '') + '搜索密钥'
    : ''
  const saved = profile?.saved_search_keys || []
  const hasSaved = (id: SearchProvider) => saved.includes(id) && d.search_keys?.[id] !== ''
  const hasDraft = (id: SearchProvider) => !!d.search_keys?.[id]?.trim()
  const usingModel = provider === 'deepseek' && official && !hasSaved(provider) && !hasDraft(provider)
  const setKey = (id: SearchProvider, key?: string) => {
    const keys = { ...d.search_keys }
    if (key === undefined) delete keys[id]
    else keys[id] = key
    edit({ search_keys: keys })
  }
  const choices = SearchEngine.options.map((value) => {
    const id = searchProvider(value)
    const Icon = symbols[value]
    const tag =
      value === 'off'
        ? undefined
        : !id
          ? '免密钥'
          : hasDraft(id)
            ? '已填写'
            : hasSaved(id)
              ? '已保存'
              : id === 'tavily'
                ? '可试用'
                : id === 'deepseek' && official
                  ? '可沿用'
                  : id === 'zhipu'
                    ? '智谱密钥'
                    : '需密钥'
    return { value, label: searchNames[value], note: descriptions[value], tag, icon: <Icon /> }
  })
  const ctrl = useRef<AbortController>()
  useEffect(() => {
    display(undefined)
    fail('')
    wait(false)
    return () => ctrl.current?.abort()
  }, [d, query])
  async function trial() {
    // Testing search is independent of model and sampling fields.
    const input = {
      web_search: d.web_search,
      base_url: d.base_url.trim(),
      api_key: d.api_key?.trim(),
      search_keys: provider ? { [provider]: d.search_keys?.[provider]?.trim() } : undefined,
    }
    const c = (ctrl.current = new AbortController())
    wait(true)
    fail('')
    display(undefined)
    try {
      const answer = await post<Research>(
        '/llm-profiles/search',
        { profile_id: profile?.id, input, query: query.trim() },
        c.signal,
      )
      if (!c.signal.aborted) display(answer)
    } catch (e) {
      if (!c.signal.aborted) fail(msg(e))
    } finally {
      if (ctrl.current === c) wait(false)
    }
  }
  const advanced = d.reasoning_protocol !== 'auto' || d.reasoning_effort !== 'auto'
  return (
    <section className="modelTools">
      <div className="toolsHead">
        <h3 className="ribbon">思考与查证</h3>
        <Woodcut name="books" />
      </div>
      <div className="toolsSelectors">
        <div className="field">
          <span>
            <Brain size={18} />
            模型思考
          </span>
          <Choice
            plate="lamp"
            name="模型思考"
            value={d.reasoning_effort}
            pick={(v) => edit({ reasoning_effort: v as ModelInput['reasoning_effort'] })}
            items={effortOptions(protocol).map((value) => ({
              value,
              label: effortTitle(value, protocol),
              note: protocol === 'qwen' && value === 'high' ? '请求开启思考模式。' : explain[value],
              icon: <Lightbulb />,
            }))}
          />
        </div>
        <div className="field">
          <span>
            <Globe2 size={18} />
            联网查资料
          </span>
          <Choice
            plate="books"
            name="联网查资料"
            value={d.web_search}
            pick={(v) => {
              edit({ web_search: v as SearchEngine })
            }}
            filters={filters}
            items={choices}
          />
        </div>
      </div>
      <details className="protocolSettings">
        <summary>
          思考协议 · {d.reasoning_protocol === 'auto' ? '自动识别为' : ''}
          {protocolNames[protocol]}
        </summary>
        <Choice
          name="思考协议"
          value={d.reasoning_protocol}
          pick={(v) => edit({ reasoning_protocol: v as ModelInput['reasoning_protocol'] })}
          plate="lamp"
          items={[
            {
              value: 'auto',
              label: '自动识别',
              note: '当前使用' + protocolNames[detect] + '，根据接口和模型 ID 判断。',
            },
            { value: 'standard', label: '通用协议', note: '用 reasoning_effort 指定思考强度。' },
            { value: 'deepseek', label: 'DeepSeek', note: '用 thinking.type 开关思考，支持深入和最高。' },
            { value: 'qwen', label: '通义千问', note: '用 enable_thinking 开关思考。' },
          ]}
        />
      </details>
      {advanced && (
        <p className="note">
          不同模型支持的档位有差异。思考可能占用输出额度，正文被截断时可调低强度或增加最大输出。
        </p>
      )}
      {d.web_search !== 'off' && (
        <div className="searchCheck">
          <p className="note searchHint">
            <b>{searchNames[d.web_search]}</b> · {descriptions[d.web_search]}。
            {provider === 'zhipu' && '智谱、搜狗和夸克共用一份智谱密钥。'}
            {provider === 'tavily' &&
              !hasSaved(provider) &&
              !hasDraft(provider) &&
              '留空可试用，达到限额后可填密钥。'}
            {usingModel && '留空将使用上面的 DeepSeek 官方模型密钥。'}
          </p>
          {provider && (
            <KeyField
              key={d.web_search}
              search
              label={label}
              hint={
                hasSaved(provider) ? '留空沿用' : usingModel || provider === 'tavily' ? '可选' : undefined
              }
              value={d.search_keys?.[provider]}
              saved={hasSaved(provider)}
              change={(value) => setKey(provider, value)}
            />
          )}
          <div className="searchTry">
            <Field label="试查关键词">
              <input
                aria-label="试查关键词"
                value={query}
                maxLength={80}
                autoComplete="off"
                onChange={(e) => change(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    if (!busy && query.trim()) void trial()
                  }
                }}
              />
            </Field>
            <Button disabled={!query.trim()} onClick={() => (busy ? ctrl.current?.abort() : void trial())}>
              <Search size={18} />
              {busy ? '取消查询' : '试查资料'}
            </Button>
          </div>
          {error && <Notice text={error} />}
          {result && <Sources data={result} expanded />}
          <p className="note">
            开书、写章和预生成时，模型按需提炼关键词，发给当前服务查一次。你也可以在灵感或导演指令中另起一行写「查资料：唐代驿站」。请勿填写隐私，模型和搜索可能另计费。
          </p>
        </div>
      )}
      {saved.length > 0 && (
        <details className="protocolSettings storedSearch">
          <summary>管理搜索密钥 · {saved.length} 份</summary>
          <p className="note">切换服务会保留密钥。勾选后点「保存并绑定」清除。</p>
          {saved.map((id) => (
            <label key={id} className="check">
              <input
                type="checkbox"
                checked={d.search_keys?.[id] === ''}
                onChange={(e) => {
                  const clear = e.target.checked
                  if (clear && provider === id && id !== 'tavily' && !(id === 'deepseek' && official)) {
                    edit({ web_search: 'off', search_keys: { ...d.search_keys, [id]: '' } })
                  } else setKey(id, clear ? '' : undefined)
                }}
              />
              清除 {providerNames[id]} 搜索密钥
            </label>
          ))}
        </details>
      )}
    </section>
  )
}
