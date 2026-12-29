import {
  deepSeekOrigin,
  searchProvider,
  providerNames,
  type ModelInput,
  type SearchEngine,
} from '@weiwan/shared'
import { check, HttpError, json } from './config.js'

export type SearchOptions = Pick<
  ModelInput,
  'base_url' | 'api_key' | 'web_search' | 'search_keys' | 'tavily_key'
>
export function searchSecrets(m: SearchOptions) {
  return [m.api_key, m.tavily_key, ...Object.values(m.search_keys ?? {})]
}
export function searchCredential(m: SearchOptions) {
  const provider = searchProvider(m.web_search)
  if (!provider) return
  const key = m.search_keys?.[provider] ?? (provider === 'tavily' ? m.tavily_key : undefined)
  if (key) return key
  if (provider === 'tavily') return
  if (provider === 'deepseek') {
    check(deepSeekOrigin(m.base_url) && m.api_key, '请输入 DeepSeek 搜索密钥，只有官方接口可以沿用模型密钥')
    return m.api_key
  }
  throw new HttpError(400, '请填写' + providerNames[provider] + '搜索密钥')
}

const wikis = { wiki: 'https://zh.wikipedia.org', wikisource: 'https://zh.wikisource.org' }
const zhipu = { zhipu: 'search_std', sogou: 'search_pro_sogou', quark: 'search_pro_quark' }
export function searchRequest(m: SearchOptions, query: string) {
  const engine = m.web_search
  const key = searchCredential(m)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'WeiwanReader/1.6 (personal novel research)',
  }
  const get = (base: string, params: Record<string, string>) => {
    const url = new URL(base)
    url.search = new URLSearchParams(params).toString()
    return { url, headers, body: undefined }
  }
  function post(url: string, fields: Record<string, unknown>, auth = 'Authorization') {
    headers['Content-Type'] = 'application/json'
    if (key) headers[auth] = auth === 'Authorization' ? 'Bearer ' + key : key
    return { url: new URL(url), headers, body: json(fields) }
  }
  switch (engine) {
    case 'off':
      throw new HttpError(400, '请先选择搜索服务')
    case 'wiki':
    case 'wikisource':
      return get(wikis[engine] + '/w/rest.php/v1/search/page', { q: query, limit: '4' })
    case 'wikidata':
      return get('https://www.wikidata.org/w/api.php', {
        action: 'wbsearchentities',
        search: query,
        language: 'zh',
        uselang: 'zh',
        format: 'json',
        limit: '4',
      })
    case 'crossref':
      return get('https://api.crossref.org/works', {
        query,
        rows: '4',
        select: 'title,URL,abstract,container-title,publisher,published',
      })
    case 'zhipu':
    case 'sogou':
    case 'quark':
      return post('https://open.bigmodel.cn/api/paas/v4/web_search', {
        search_query: query,
        search_engine: zhipu[engine],
        search_intent: false,
        content_size: 'medium',
        ...(engine !== 'quark' && { count: engine === 'sogou' ? 10 : 4 }),
      })
    case 'bocha':
      return post('https://api.bochaai.com/v1/web-search', {
        query,
        freshness: 'noLimit',
        summary: true,
        count: 4,
      })
    case 'deepseek':
      return post('https://api.deepseek.com/v1/tools/search', {
        query,
        type: 'text',
        count: 4,
        need_content: false,
      })
    case 'brave':
      return post(
        'https://api.search.brave.com/res/v1/llm/context',
        {
          q: query,
          maximum_number_of_urls: 4,
          maximum_number_of_tokens: 2048,
          enable_local: false,
          ...(/\p{Script=Han}/u.test(query) && { search_lang: 'zh-hans' }),
        },
        'X-Subscription-Token',
      )
    case 'exa':
      return post(
        'https://api.exa.ai/search',
        { query, type: 'auto', numResults: 4, contents: { highlights: true } },
        'x-api-key',
      )
    case 'tavily':
      if (!key) headers['X-Tavily-Access-Mode'] = 'keyless'
      return post('https://api.tavily.com/search', {
        query,
        max_results: 4,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
      })
  }
}

type Row = Record<string, unknown>
function object(v: unknown): Row {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {}
}
function strings(v: unknown) {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').join(' … ') : ''
}
function entries(engine: SearchEngine, data: Row) {
  switch (engine) {
    case 'wiki':
    case 'wikisource':
      return data.pages
    case 'wikidata':
      return data.search
    case 'crossref':
      return object(data.message).items
    case 'bocha':
      return object(object(data.data).webPages).value
    case 'zhipu':
    case 'sogou':
    case 'quark':
      return data.search_result
    case 'brave':
      return object(data.grounding).generic
    default:
      return data.results
  }
}
export function* searchRows(engine: SearchEngine, payload: unknown) {
  const rows = entries(engine, object(payload))
  check(Array.isArray(rows), '搜索响应格式有变化，请检查服务', 502)
  for (const item of rows) {
    const r = object(item)
    switch (engine) {
      case 'wiki':
      case 'wikisource': {
        if (typeof r.key !== 'string' || !r.key) continue
        yield {
          title: r.title,
          excerpt: r.excerpt || r.description,
          url: wikis[engine] + '/wiki/' + encodeURIComponent(r.key),
        }
        break
      }
      case 'wikidata': {
        if (typeof r.id !== 'string' || !/^Q[0-9]+$/.test(r.id)) continue
        yield {
          title: r.label,
          excerpt: r.description || strings(r.aliases),
          url: 'https://www.wikidata.org/wiki/' + r.id,
        }
        break
      }
      case 'crossref': {
        const dates = object(r.published)['date-parts']
        const year = Array.isArray(dates) && Array.isArray(dates[0]) ? dates[0][0] : undefined
        const citation = [
          strings(r['container-title']),
          r.publisher,
          Number.isInteger(year) ? String(year) : '',
        ]
          .filter((v) => typeof v === 'string' && v)
          .join(' · ')
        yield {
          title: strings(r.title),
          url: r.URL,
          excerpt: r.abstract || (citation && '出版信息 · ' + citation),
        }
        break
      }
      case 'bocha':
        yield { title: r.name, url: r.url, excerpt: r.summary || r.snippet }
        break
      case 'zhipu':
      case 'sogou':
      case 'quark':
        yield { title: r.title, url: r.link, excerpt: r.content }
        break
      default:
        yield {
          title: r.title,
          url: r.url,
          excerpt:
            r.summary ||
            r.snippet ||
            r.content ||
            strings(r.snippets) ||
            strings(r.highlights) ||
            r.text ||
            r.description,
        }
    }
  }
}

export function queryGuide(engine: SearchEngine) {
  switch (engine) {
    case 'wiki':
      return '给出一个最相关的中文百科词条名，尽量简短。'
    case 'wikisource':
      return '只给出史料、古籍的篇名或原文短语，优先用繁体。'
    case 'wikidata':
      return '给出待查的人物、地点或事物的标准中文名称。'
    case 'crossref':
      return '用简短的学术关键词查询论文，优先使用英文。'
    default:
      return '用简短关键词，最多 40 字。'
  }
}
