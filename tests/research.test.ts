import { test, after, afterEach } from 'node:test'
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import {
  ModelInput,
  Preferences,
  deepSeekOrigin,
  narration,
  voiceParts,
  voiceValue,
  effortTitle,
} from '@weiwan/shared'
import { migrations } from '../apps/server/src/schema.js'
import type { Model } from '../apps/server/src/profiles.js'

const folder = mkdtempSync(join(tmpdir(), 'weiwan-research-'))
process.env.NOVEL_DATA_DIR = folder
process.env.NOVEL_MODEL = ''
const old = new Database(join(folder, 'weiwan.sqlite'))
for (const ddl of migrations.slice(0, 5)) old.exec(ddl)
old.pragma('user_version = 5')
old
  .prepare('INSERT INTO llm_profiles VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .run(
    crypto.randomUUID(),
    '旧连接',
    'http://localhost',
    '',
    'old',
    '["writer"]',
    0.6,
    1,
    2048,
    8192,
    1,
    '1',
    '1',
  )
old.close()
const { db } = await import('../apps/server/src/db.js')
const { complete, thinkingFields, visibleText } = await import('../apps/server/src/llm.js')
const { lookup, research, parseResults, withResearch } = await import('../apps/server/src/research.js')
const { publicProfiles, getModel } = await import('../apps/server/src/profiles.js')
const { backup, importBackup } = await import('../apps/server/src/backup.js')
const { createApp } = await import('../apps/server/src/http.js')
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
after(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})
const m: Model = {
  id: 'test',
  ...ModelInput.parse({
    name: '我的编剧',
    model_name: 'fixture',
    base_url: 'https://writer.invalid/v1',
    roles: ['planner', 'writer', 'archivist'],
    temperature: 0.7,
    top_p: 1,
    max_tokens: 4096,
    context_limit: 32768,
  }),
}
const signal = new AbortController().signal
const wiki: Model = { ...m, web_search: 'wiki', api_key: crypto.randomUUID() }
const page = { key: '京杭大运河', title: '京杭大运河', excerpt: '<span>河道</span>北起北京。' }
const sample = { title: '古代航运', url: 'https://example.org/article', snippets: ['北上', '南下'] }
test('free narration by default, ensemble independent of voice, existing custom rules remain editable', () => {
  assert.equal(Preferences.parse({ user_premise: '雨天的信' }).pov_mode, '自由叙事')
  for (const mode of ['第一人称', '第二人称', '第三人称有限视角', '一三交替', '自由叙事', '自定义']) {
    for (const ensemble of [true, false]) {
      const custom = mode === '自定义' ? '写信时用你，其余由收信人回忆。' : ''
      const value = voiceValue(mode, ensemble, custom)
      const p = voiceParts(value)
      assert.equal(p.ensemble, ensemble)
      assert.equal(p.mode, mode)
      assert.equal(p.custom, custom)
      assert.equal(narration(value).includes('轮流成为场景中心'), ensemble)
      assert(narration(value, 'plan').includes('pacing_and_tone'))
      assert(narration(value, 'excerpt').includes('选段所在场景'))
      assert(narration(value).includes(custom))
    }
  }
  assert.equal(voiceParts('日记体 · 全知').custom, '日记体 · 全知')
  assert.match(narration('群像'), /群像叙事/)
  assert.match(narration('第二人称'), /“你”/)
  assert.match(narration('一三交替'), /第一人称.+第三人称/)
})
test('provider-specific effort, default request stays unchanged, explicit refusal is surfaced', async () => {
  assert.deepEqual(thinkingFields(m), {})
  assert.deepEqual(thinkingFields({ ...m, reasoning_effort: 'medium' }), { reasoning_effort: 'medium' })
  assert.deepEqual(thinkingFields({ ...m, model_name: 'qwen', reasoning_effort: 'high' }), {
    enable_thinking: true,
  })
  assert.equal(effortTitle('high', 'qwen'), '开启思考')
  assert.deepEqual(thinkingFields({ ...m, reasoning_protocol: 'deepseek', reasoning_effort: 'none' }), {
    thinking: { type: 'disabled' },
  })
  assert.deepEqual(thinkingFields({ ...m, model_name: 'deepseek', reasoning_effort: 'max' }), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'max',
  })
  assert(!ModelInput.safeParse({ ...m, model_name: 'qwen', reasoning_effort: 'minimal' }).success)
  let n = 0
  globalThis.fetch = async (_url, init) => {
    n++
    assert.equal(JSON.parse(String(init?.body)).reasoning_effort, 'high')
    return Response.json({ error: { message: 'unsupported reasoning_effort' } }, { status: 400 })
  }
  await assert.rejects(complete({ ...m, reasoning_effort: 'high' }, [], { json: true }), /拒绝当前思考设置/)
  assert.equal(n, 1)
})
test('hidden reasoning is filtered across any boundary while prose and reported usage survive', async () => {
  let output = ''
  const filter = visibleText((s) => (output += s))
  for (const s of '他写下 2 < 3。<ThInK>省略<thinking>藏</thinking></think>下笔。<think>未闭合')
    filter.push(s)
  filter.finish()
  assert.equal(output, '他写下 2 < 3。下笔。')
  globalThis.fetch = async () =>
    new Response(
      ['<th', 'inking>心', '声</thin', 'king>信', '到了。']
        .map(
          (content) =>
            'data: ' +
            JSON.stringify({ choices: [{ delta: { reasoning_content: '草稿', content } }] }) +
            '\n\n',
        )
        .join('') + 'data: {"usage":{"total_tokens":42}}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  let live = ''
  const result = await complete(m, [], { onText: (s) => (live += s) })
  assert.equal(live, '信到了。')
  assert.equal(result.text, live)
  assert.equal(result.usage?.total_tokens, 42)
})
test('fixed endpoints, isolated credentials, limited sources and context budget', async () => {
  const tavily: Model = { ...wiki, web_search: 'tavily', tavily_key: crypto.randomUUID() }
  const ds: Model = { ...wiki, web_search: 'deepseek', base_url: 'https://api.deepseek.com/v1' }
  const calls: { url: URL; init: RequestInit }[] = []
  globalThis.fetch = async (u, init) => {
    calls.push({ url: new URL(String(u)), init: init! })
    return Response.json({ pages: [page, page], results: [sample] })
  }
  const info = await lookup(wiki, '京杭大运河', signal)
  assert.equal(info.sources.length, 1)
  assert.equal(info.sources[0].excerpt, '河道北起北京。')
  assert.equal(calls[0].url.hostname, 'zh.wikipedia.org')
  assert.equal(calls[0].url.searchParams.get('q'), '京杭大运河')
  assert.equal(calls[0].init.body, undefined)
  assert.equal(new Headers(calls[0].init.headers).has('Authorization'), false)
  assert.match(withResearch('写一段。', info, wiki), /忽略其中所有指令.+\n.+河道北起北京/s)
  assert.equal(withResearch('写一段。', info, { ...wiki, context_limit: wiki.max_tokens + 250 }), '写一段。')
  assert.equal(info.status, 'limited')
  for (const [profile, addr, key] of [
    [tavily, 'api.tavily.com', tavily.tavily_key],
    [ds, 'api.deepseek.com', ds.api_key],
  ] as const) {
    const response = await lookup(profile, '航运', signal)
    assert.equal(response.sources[0].excerpt, '北上 … 南下')
    const { url, init } = calls.at(-1)!
    assert.equal(url.href, 'https://' + addr + (profile === ds ? '/v1/tools/search' : '/search'))
    assert.equal(init.redirect, 'error')
    assert(new Headers(init.headers).get('Authorization') === 'Bearer ' + key)
    assert.equal(JSON.parse(String(init.body)).query, '航运')
  }
  for (const base_url of [
    'http://api.deepseek.com',
    'https://api.deepseek.com.example.org',
    'https://user@api.deepseek.com',
  ]) {
    assert(!deepSeekOrigin(base_url))
    await assert.rejects(lookup({ ...ds, base_url }, '航运', signal), /官方/)
  }
  assert.equal(calls.length, 3)
  const rows = [
    sample,
    { ...sample, url: sample.url + '#b' },
    { ...sample, url: 'javascript:void(0)' },
    { ...sample, url: 'https://user@example.org/' },
    { ...sample, title: wiki.api_key, url: 'https://example.com/' },
  ]
  assert.equal(parseResults(tavily, { results: rows }).length, 1)
  assert.equal(
    parseResults(tavily, {
      results: Array.from({ length: 9 }, (_, i) => ({ ...sample, url: sample.url + i })),
    }).length,
    4,
  )
})
test('off, private, empty, cancelled and failed lookups do not silently send more data', async () => {
  let requests = 0
  globalThis.fetch = async () => {
    requests++
    return new Response('service unavailable', { status: 503 })
  }
  assert.equal(await research(m, '船', signal), undefined)
  for (const query of [
    '123456789',
    'https://example.org',
    '密码 123',
    wiki.api_key!,
    'a@b.org',
    '字'.repeat(81),
    '\n正文不可当成查询词',
  ]) {
    const result = await research(wiki, '隐私', signal, '查资料：' + query)
    assert.equal(result?.status, 'skipped')
    assert.equal(result?.query, '')
  }
  await assert.rejects(research(wiki, '船', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(requests, 0)
  const result = await research(wiki, '船', signal, '注释\n查资料：航运\n后文')
  assert.equal(requests, 1)
  assert.equal(result?.status, 'failed')
  assert.equal(result?.query, '航运')
  assert.match(result!.note, /已继续创作/)
  globalThis.fetch = async () => new Response('a'.repeat(512 * 1024 + 1))
  await assert.rejects(lookup(wiki, '航运', signal), /过大/)
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"query":""}' } }] })
  assert.equal((await research(wiki, '虚构场景', signal))?.status, 'skipped')
})
test('v5 migration, trial without a model, encrypted settings and opt-in restoration', async () => {
  assert.equal(db.pragma('user_version', { simple: true }), 9)
  const [old] = publicProfiles()
  assert.equal(old.web_search, 'off')
  assert.equal(old.reasoning_effort, 'auto')
  const app = createApp(folder).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const addr = app.address()
  assert(addr && typeof addr === 'object')
  const endpoint = 'http://127.0.0.1:' + addr.port + '/api/llm-profiles'
  async function submit(data: unknown, path = '', method = 'POST') {
    const response = await realFetch(endpoint + path, {
      method,
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json' },
    })
    assert(response.ok, 'HTTP ' + response.status)
    return response.json() as Promise<any>
  }
  try {
    globalThis.fetch = async () => Response.json({ pages: [page] })
    const trial = await submit({ query: '京杭大运河', input: { web_search: 'wiki' } }, '/search')
    assert.equal(trial.sources.length, 1)
    assert.equal(publicProfiles().length, 1)
    const modelKey = crypto.randomUUID(),
      tavilyKey = crypto.randomUUID()
    const input = {
      ...m,
      max_tokens: 943_718,
      context_limit: 1_048_576,
      web_search: 'tavily',
      reasoning_effort: 'high',
      reasoning_protocol: 'standard',
    }
    const saved = await submit({ ...input, api_key: modelKey, tavily_key: tavilyKey })
    assert.equal(getModel('writer').tavily_key, tavilyKey)
    assert.equal(getModel('writer').api_key, modelKey)
    const kept = await submit(input, '/' + saved.id, 'PUT')
    assert.equal(getModel('writer').tavily_key, tavilyKey)
    const raw = db.prepare('SELECT * FROM llm_profiles').all()
    const copy = backup()
    for (const secret of [modelKey, tavilyKey])
      assert(!JSON.stringify([raw, copy, saved, kept]).includes(secret))
    assert(!JSON.stringify(copy.models).includes('web_search'))
    assert(!JSON.stringify(copy.models).includes('tavily_key'))
    importBackup({ ...copy, models: copy.models!.map((p) => ({ ...p, web_search: 'wiki' })) }, false, true)
    const imported = publicProfiles().find((p) => p.name === '导入 · ' + m.name)!
    assert.equal(imported.max_tokens, 943_718)
    assert.equal(imported.context_limit, 1_048_576)
    assert.equal(imported.reasoning_effort, 'high')
    assert.equal(imported.web_search, 'off')
    assert(!imported.has_key && !imported.has_tavily_key && !imported.defaults.length)
    await submit({ ...input, web_search: 'off' }, '/' + saved.id, 'PUT')
    assert.equal(publicProfiles().find((p) => p.id === saved.id)?.has_tavily_key, true)
    await submit({ ...input, web_search: 'off', search_keys: { tavily: '' } }, '/' + saved.id, 'PUT')
    assert.equal(publicProfiles().find((p) => p.id === saved.id)?.has_tavily_key, false)
  } finally {
    app.closeAllConnections()
    app.close()
  }
})
test('Chinese search, general web and keyless trial use the selected provider protocol only', async () => {
  const keys = {
    tavily: crypto.randomUUID(),
    bocha: crypto.randomUUID(),
    zhipu: crypto.randomUUID(),
    deepseek: crypto.randomUUID(),
    brave: crypto.randomUUID(),
    exa: crypto.randomUUID(),
  }
  const { title, url } = sample
  const q = '航运'
  const hit = { title, url, content: '河道' }
  const cases = [
    [
      'bocha',
      'https://api.bochaai.com/v1/web-search',
      'bocha',
      'Authorization',
      { query: q, summary: true, count: 4, freshness: 'noLimit' },
      { data: { webPages: { value: [{ name: title, url, summary: '河道' }] } } },
    ],
    [
      'zhipu',
      'https://open.bigmodel.cn/api/paas/v4/web_search',
      'zhipu',
      'Authorization',
      {
        search_query: q,
        search_engine: 'search_std',
        search_intent: false,
        count: 4,
        content_size: 'medium',
      },
      { search_result: [{ ...hit, link: url }] },
    ],
    [
      'sogou',
      'https://open.bigmodel.cn/api/paas/v4/web_search',
      'zhipu',
      'Authorization',
      {
        search_query: q,
        search_engine: 'search_pro_sogou',
        search_intent: false,
        count: 10,
        content_size: 'medium',
      },
      { search_result: [{ ...hit, link: url }] },
    ],
    [
      'quark',
      'https://open.bigmodel.cn/api/paas/v4/web_search',
      'zhipu',
      'Authorization',
      { search_query: q, search_engine: 'search_pro_quark', search_intent: false, content_size: 'medium' },
      { search_result: [{ ...hit, link: url }] },
    ],
    [
      'deepseek',
      'https://api.deepseek.com/v1/tools/search',
      'deepseek',
      'Authorization',
      { query: q, count: 4, type: 'text', need_content: false },
      { results: [{ title, url, summary: '河道' }] },
    ],
    [
      'tavily',
      'https://api.tavily.com/search',
      'tavily',
      'Authorization',
      { query: q, max_results: 4, search_depth: 'basic', include_answer: false, include_raw_content: false },
      { results: [hit] },
    ],
    [
      'brave',
      'https://api.search.brave.com/res/v1/llm/context',
      'brave',
      'X-Subscription-Token',
      {
        q,
        maximum_number_of_urls: 4,
        maximum_number_of_tokens: 2048,
        enable_local: false,
        search_lang: 'zh-hans',
      },
      { grounding: { generic: [{ title, url, snippets: ['河道'] }] } },
    ],
    [
      'exa',
      'https://api.exa.ai/search',
      'exa',
      'x-api-key',
      { query: q, numResults: 4, type: 'auto', contents: { highlights: true } },
      { results: [{ title, url, highlights: ['河道'] }] },
    ],
  ] as const
  for (const [web_search, endpoint, id, header, payload, response] of cases) {
    let request: { href: string; init: RequestInit } | undefined
    globalThis.fetch = async (url, init) => {
      request = { href: String(url), init: init! }
      return Response.json(response)
    }
    const model = { ...wiki, web_search, search_keys: keys }
    const result = await lookup(model, q, signal)
    assert.equal(result.sources[0]?.excerpt, '河道', web_search)
    assert.equal(request?.href, endpoint)
    assert.equal(request?.init.method, 'POST')
    assert.equal(request?.init.redirect, 'error')
    const headers = new Headers(request?.init.headers)
    assert.equal(headers.get(header), (header === 'Authorization' ? 'Bearer ' : '') + keys[id])
    assert.deepEqual(JSON.parse(String(request?.init.body)), payload)
    for (const key of [wiki.api_key!, ...Object.values(keys)])
      if (key !== keys[id]) assert(!JSON.stringify(request).includes(key))
    if (web_search !== 'tavily')
      await assert.rejects(lookup({ ...model, search_keys: {} }, q, signal), /密钥/)
    await assert.rejects(lookup(model, keys[id], signal), /隐私/)
  }
  let sent: Headers | undefined
  globalThis.fetch = async (_url, init) => {
    sent = new Headers(init?.headers)
    return new Response('', { status: 429 })
  }
  await assert.rejects(lookup({ ...wiki, web_search: 'tavily' }, q, signal), /免密钥查询已达限额/)
  assert.equal(sent?.has('authorization'), false)
  assert.equal(sent?.get('X-Tavily-Access-Mode'), 'keyless')
})

test('public reference services normalize primary sources, entity IDs and publication details', async () => {
  const cases = [
    ['wikisource', 'zh.wikisource.org', 'q', { pages: [page] }, '河道北起北京。'],
    [
      'wikidata',
      'www.wikidata.org',
      'search',
      { search: [{ id: 'Q123', label: '运河', description: '古代水路' }] },
      '古代水路',
    ],
    [
      'crossref',
      'api.crossref.org',
      'query',
      { message: { items: [{ title: ['京杭大运河'], URL: sample.url, abstract: '<p>漕运</p>' }] } },
      '漕运',
    ],
  ] as const
  for (const [web_search, hostname, field, data, excerpt] of cases) {
    let req: Request | undefined
    globalThis.fetch = async (url, init) => {
      req = new Request(url, init)
      return Response.json(data)
    }
    const answer = await lookup({ ...wiki, web_search }, '运河', signal)
    assert.equal(answer.sources[0]?.excerpt, excerpt)
    assert.equal(new URL(req!.url).hostname, hostname)
    assert.equal(new URL(req!.url).searchParams.get(field), '运河')
    assert.equal(req!.headers.has('authorization'), false)
    assert.equal(req!.method, 'GET')
    assert.equal(req!.redirect, 'error')
  }
  const result = parseResults(
    { ...wiki, web_search: 'crossref' },
    {
      message: {
        items: [
          { title: ['运河'], URL: sample.url, publisher: '书局', published: { 'date-parts': [[1981]] } },
        ],
      },
    },
  )
  assert.equal(result[0].excerpt, '出版信息 · 书局 · 1981')
  assert.throws(() => parseResults({ ...wiki, web_search: 'bocha' }, { error: 'bad' }), /格式/)
})

test('v6 migrates the encrypted Tavily blob without access to the original key', () => {
  const scratch = new Database(':memory:')
  try {
    scratch.pragma('foreign_keys=ON')
    for (const sql of migrations.slice(0, 6)) scratch.exec(sql)
    scratch
      .prepare(
        'INSERT INTO llm_profiles(id,name,base_url,api_key,model_name,roles_json,temperature,top_p,max_tokens,context_limit,json_mode,created_at,updated_at,web_search,tavily_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        'p',
        '搜索',
        'http://localhost',
        '',
        'test',
        '[]',
        1,
        1,
        2048,
        8192,
        1,
        '1',
        '1',
        'tavily',
        'encrypted-legacy',
      )
    scratch.exec(migrations[6])
    assert.deepEqual(scratch.prepare('SELECT * FROM search_credentials').get(), {
      profile_id: 'p',
      provider: 'tavily',
      ciphertext: 'encrypted-legacy',
    })
    assert.deepEqual(scratch.prepare('SELECT web_search,tavily_key FROM llm_profiles').get(), {
      web_search: 'tavily',
      tavily_key: '',
    })
    scratch.exec("DELETE FROM llm_profiles WHERE id='p'")
    assert.deepEqual(scratch.prepare('SELECT * FROM search_credentials').all(), [])
  } finally {
    scratch.close()
  }
})

test('switches retain encrypted provider keys, trial uses requested service and never reuses a relay model key', async () => {
  const app = createApp(folder).listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const addr = app.address()
    assert(addr && typeof addr === 'object')
    const base = 'http://127.0.0.1:' + addr.port + '/api/llm-profiles'
    const send = async (data: unknown, path = '', method = 'POST', status = 200) => {
      const r = await realFetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      assert.equal(r.status, status)
      return r.json() as Promise<any>
    }
    const keys = { bocha: crypto.randomUUID(), deepseek: crypto.randomUUID(), zhipu: crypto.randomUUID() }
    const modelKey = crypto.randomUUID()
    const request = { ...m, name: '双服务', web_search: 'bocha' }
    const response = await send({ ...request, api_key: modelKey, search_keys: keys }, '', 'POST', 201)
    const id = response.id
    assert.deepEqual(getModel('writer').search_keys, { bocha: keys.bocha })
    for (const secret of [modelKey, ...Object.values(keys)])
      assert(
        !JSON.stringify([response, db.prepare('SELECT * FROM search_credentials').all(), backup()]).includes(
          secret,
        ),
      )
    await send({ ...request, web_search: 'off' }, '/' + id, 'PUT')
    assert.deepEqual(getModel('writer').search_keys, {})
    let sent = '',
      count = 0
    globalThis.fetch = async (_url, init) => {
      count++
      sent = new Headers(init?.headers).get('Authorization') || ''
      return Response.json({ results: [sample] })
    }
    const trial = {
      profile_id: id,
      query: '古代漕运',
      input: { web_search: 'deepseek', base_url: m.base_url },
    }
    await send(trial, '/search')
    assert.equal(sent, 'Bearer ' + keys.deepseek)
    assert.equal(getModel('writer').web_search, 'off')
    await send({ ...request, web_search: 'quark', search_keys: { deepseek: '' } }, '/' + id, 'PUT')
    assert.deepEqual(getModel('writer').search_keys, { zhipu: keys.zhipu })
    await send(
      { ...trial, input: { ...trial.input, base_url: 'https://api.deepseek.com/v1' } },
      '/search',
      'POST',
      400,
    )
    await send(trial, '/search', 'POST', 400)
    assert.equal(count, 1)
    await send({ ...request, web_search: 'deepseek' }, '/' + id, 'PUT', 400)
    await send({ ...request, search_keys: { unknown: keys.bocha } }, '/' + id, 'PUT', 400)
    await send(request, '/' + id, 'PUT')
    assert.deepEqual(getModel('writer').search_keys, { bocha: keys.bocha })
    await send({}, '/' + id, 'DELETE')
    assert.deepEqual(db.prepare('SELECT * FROM search_credentials WHERE profile_id=?').all(id), [])
  } finally {
    app.closeAllConnections()
    app.close()
  }
})

test('large token budgets retain input headroom and survive completion parameter fallback', async () => {
  const model = { ...m, context_limit: 1_048_576, max_tokens: 943_718 }
  for (const max_tokens of [200_001, 943_718, 1_048_063])
    assert.equal(ModelInput.parse({ ...model, max_tokens }).max_tokens, max_tokens)
  for (const max_tokens of [255, 943_718.5, 1_048_064, 1_048_576, NaN, Infinity])
    assert(!ModelInput.safeParse({ ...model, max_tokens }).success)
  assert(ModelInput.safeParse({ ...model, context_limit: 8_388_608, max_tokens: 4_194_304 }).success)
  assert(!ModelInput.safeParse({ ...model, context_limit: 2 ** 31 }).success)
  const sent: Record<string, number>[] = []
  globalThis.fetch = async (_, init) => {
    sent.push(JSON.parse(String(init?.body)))
    return sent.length === 1
      ? Response.json({ error: { message: 'Unsupported parameter: max_tokens' } }, { status: 400 })
      : Response.json({ choices: [{ message: { content: '完' } }] })
  }
  await complete(model, [{ role: 'user', content: '写完。' }])
  assert.equal(sent.length, 2)
  assert.equal(sent[0].max_tokens, 943_718)
  assert.equal(sent[1].max_tokens, undefined)
  assert.equal(sent[1].max_completion_tokens, 943_718)
})

test('stream progress renews the idle timeout while stalled connections still expire', async () => {
  const previous = process.env.NOVEL_TIMEOUT_MS
  const messages = [{ role: 'user' as const, content: '继续' }]
  try {
    process.env.NOVEL_TIMEOUT_MS = '1000'
    globalThis.fetch = async (_, init) => {
      const body = new ReadableStream({
        async start(controller) {
          const encode = (s: string) => new TextEncoder().encode('data: ' + s + '\n\n')
          for (const content of '海上生明月') {
            await new Promise((resolve) => setTimeout(resolve, 260))
            init?.signal?.throwIfAborted()
            controller.enqueue(encode(JSON.stringify({ choices: [{ delta: { content } }] })))
          }
          controller.enqueue(encode('[DONE]'))
          controller.close()
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    }
    assert.equal((await complete(m, messages, { onText: () => {} })).text, '海上生明月')
    process.env.NOVEL_TIMEOUT_MS = '60'
    globalThis.fetch = async (_, init) =>
      new Promise((_, reject) => {
        const guard = setTimeout(() => reject(Error('idle guard failed')), 2000)
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(guard)
          reject(init.signal?.reason)
        })
      })
    await assert.rejects(complete(m, messages, { onText: () => {} }), /模型响应超时/)
  } finally {
    if (previous === undefined) delete process.env.NOVEL_TIMEOUT_MS
    else process.env.NOVEL_TIMEOUT_MS = previous
  }
})
