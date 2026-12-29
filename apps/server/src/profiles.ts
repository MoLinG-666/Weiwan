import { Router } from 'express'
import {
  Effort,
  SearchEngine,
  SearchKeys,
  type SearchProvider,
  searchProvider,
  deepSeekOrigin,
  ModelInput,
  Role,
  roleNames,
  z,
  type Profile,
  type Template,
} from '@weiwan/shared'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, dataDir, HttpError, json, now, parse, uid } from './config.js'
import { atomic, insert, many, must, one, run, setting, setSetting, update } from './db.js'
import { defaults } from './templates.js'
import { searchCredential, type SearchOptions } from './search-services.js'
import { lookup } from './research.js'
import { complete, redact } from './llm.js'

const path = join(dataDir, 'local.key')
function secret() {
  if (!existsSync(path)) writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx' })
  return readFileSync(path)
}
export function seal(value: string) {
  if (!value) return ''
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', secret(), iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
}
export function unseal(value: string) {
  if (!value) return ''
  try {
    const bytes = Buffer.from(value, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', secret(), bytes.subarray(0, 12))
    cipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
  } catch {
    throw new HttpError(400, '本机密钥文件已变更，请重新填写模型密钥')
  }
}
type Row = Omit<ModelInput, 'roles' | 'api_key' | 'json_mode' | 'search_keys'> & {
  id: string
  roles_json: string
  api_key: string
  json_mode: number
}
export type Model = ModelInput & { id: string }
function fromEnvironment(): Model | undefined {
  const model_name = process.env.NOVEL_MODEL
  if (!model_name) return
  const override = process.env.NOVEL_BASE_URL
  return {
    id: 'env',
    name: '环境默认模型',
    model_name,
    roles: Role.options,
    base_url: override || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    api_key: process.env.NOVEL_API_KEY ?? (override ? '' : process.env.OPENAI_API_KEY),
    temperature: 0.8,
    top_p: 1,
    max_tokens: Number(process.env.NOVEL_OUTPUT || 8192),
    context_limit: Number(process.env.NOVEL_CONTEXT || 32768),
    json_mode: true,
    reasoning_effort: Effort.catch('auto').parse(process.env.NOVEL_REASONING),
    reasoning_protocol: 'auto',
    web_search: 'off',
  }
}
function displayUrl(url: string) {
  try {
    const u = new URL(url)
    if (u.search || u.hash || u.username || u.password) return u.origin + u.pathname
    return url
  } catch {
    return '请检查接口地址'
  }
}
export function publicProfiles(): Profile[] {
  const env = fromEnvironment()
  const rows = many<Row>('SELECT * FROM llm_profiles ORDER BY updated_at DESC')
  const all = [
    ...rows.map((r) => ({ ...r, roles: parse<Role[]>(r.roles_json), json_mode: !!r.json_mode })),
    ...(env ? [env] : []),
  ]
  const saved = new Map<string, SearchProvider[]>()
  for (const row of many<{ profile_id: string; provider: SearchProvider }>(
    'SELECT profile_id,provider FROM search_credentials ORDER BY provider',
  )) {
    const ids = saved.get(row.profile_id) ?? []
    ids.push(row.provider)
    saved.set(row.profile_id, ids)
  }
  const bindings = new Map(Role.options.map((role) => [role, binding(role)]))
  return all.map((m) => ({
    id: m.id,
    name: m.name,
    base_url: displayUrl(m.base_url),
    has_key: !!m.api_key,
    has_tavily_key: saved.get(m.id)?.includes('tavily') ?? false,
    saved_search_keys: saved.get(m.id) ?? [],
    reasoning_effort: m.reasoning_effort,
    reasoning_protocol: m.reasoning_protocol,
    web_search: m.web_search,
    roles: m.roles,
    model_name: m.model_name,
    temperature: m.temperature,
    top_p: m.top_p,
    max_tokens: m.max_tokens,
    context_limit: m.context_limit,
    json_mode: m.json_mode,
    environment: m.id === 'env',
    defaults: m.roles.filter((role) => bindings.get(role) === m.id),
  }))
}
function binding(role: Role) {
  return (
    one<{ profile_id: string }>('SELECT profile_id FROM role_bindings WHERE role=?', role)?.profile_id ??
    (fromEnvironment() ? 'env' : undefined)
  )
}
// Only the requested provider's secret is read. A missing field retains the
// existing value. An explicit empty string removes it on save.
function edits(m: SearchOptions): SearchKeys {
  return { ...(m.tavily_key !== undefined && { tavily: m.tavily_key }), ...m.search_keys }
}
function selectedKeys(id: string | undefined, m: SearchOptions): SearchKeys {
  const provider = searchProvider(m.web_search)
  if (!provider) return {}
  const draft = edits(m)[provider]
  if (draft !== undefined) return { [provider]: draft }
  const row =
    id &&
    one<{ ciphertext: string }>(
      'SELECT ciphertext FROM search_credentials WHERE profile_id=? AND provider=?',
      id,
      provider,
    )
  return row ? { [provider]: unseal(row.ciphertext) } : {}
}
function model(id: string): Model {
  if (id === 'env') {
    const m = fromEnvironment()
    check(m, '未启用环境模型')
    return m
  }
  const row = must<Row>('SELECT * FROM llm_profiles WHERE id=?', id)
  const keys = selectedKeys(id, { web_search: row.web_search, base_url: row.base_url })
  return {
    ...row,
    search_keys: keys,
    tavily_key: keys.tavily,
    api_key: unseal(row.api_key),
    roles: parse(row.roles_json),
    json_mode: !!row.json_mode,
  }
}
export function getModel(role: Role) {
  const id = binding(role)
  check(id, '请先在设置中连接' + roleNames[role] + '模型', 422)
  return model(id)
}
function save(body: unknown, id?: string) {
  const input = ModelInput.parse(body)
  const old = id ? must<Row>('SELECT * FROM llm_profiles WHERE id=?', id) : undefined
  const profileId = id || uid()
  check(
    !old || input.api_key !== undefined || old.base_url === input.base_url || !old.api_key,
    '更改接口地址时请重新输入密钥，或清空旧密钥',
  )
  searchCredential({
    ...input,
    api_key: input.api_key ?? (old?.api_key && 'stored'),
    search_keys: selectedKeys(id, input),
  })
  const data = {
    name: input.name,
    reasoning_effort: input.reasoning_effort,
    reasoning_protocol: input.reasoning_protocol,
    web_search: input.web_search,
    base_url: input.base_url,
    api_key: input.api_key === undefined ? old?.api_key || '' : seal(input.api_key),
    model_name: input.model_name,
    roles_json: json(input.roles),
    temperature: input.temperature,
    top_p: input.top_p,
    max_tokens: input.max_tokens,
    context_limit: input.context_limit,
    json_mode: +input.json_mode,
    updated_at: now(),
  }
  atomic(() => {
    if (old) update('llm_profiles', data, 'id=?', id)
    else insert('llm_profiles', { id: profileId, ...data, created_at: now() })
    for (const [provider, key] of Object.entries(edits(input))) {
      if (key)
        run(
          'INSERT OR REPLACE INTO search_credentials(profile_id,provider,ciphertext) VALUES (?,?,?)',
          profileId,
          provider,
          seal(key),
        )
      else run('DELETE FROM search_credentials WHERE profile_id=? AND provider=?', profileId, provider)
    }
    run('DELETE FROM role_bindings WHERE profile_id=?', profileId)
    for (const role of input.roles) run('INSERT OR REPLACE INTO role_bindings VALUES (?,?)', role, profileId)
  })
  return { id: profileId, profiles: publicProfiles() }
}
export const settingsRouter: Router = Router()
const r = settingsRouter
r.get('/llm-profiles', (_, res) => {
  res.json(publicProfiles())
})
r.post('/llm-profiles', (req, res) => {
  res.status(201).json(save(req.body))
})
r.put('/llm-profiles/:id', (req, res) => {
  res.json(save(req.body, req.params.id))
})
r.delete('/llm-profiles/:id', (req, res) => {
  const id = req.params.id
  check(id !== 'env', '环境模型仅可从环境变量管理')
  atomic(() => {
    run('DELETE FROM role_bindings WHERE profile_id=?', id)
    run('DELETE FROM llm_profiles WHERE id=?', id)
  })
  res.json(publicProfiles())
})
r.post('/llm-profiles/:id/bind', (req, res) => {
  const m = model(req.params.id),
    roles = z.array(Role).min(1).parse(req.body.roles)
  atomic(() => {
    for (const role of roles) {
      check(m.roles.includes(role), '此模型没有配置该职责')
      run('INSERT OR REPLACE INTO role_bindings VALUES (?,?)', role, m.id)
    }
  })
  res.json(publicProfiles())
})
async function probe(m: Model, connection: AbortSignal) {
  const start = Date.now()
  const timeout = AbortSignal.timeout(45000)
  try {
    const v = await complete(
      {
        ...m,
        max_tokens: Math.min(
          m.reasoning_effort === 'auto' || m.reasoning_effort === 'none' ? 512 : 2048,
          m.max_tokens,
        ),
      },
      [{ role: 'user', content: '请只回复「连接成功」。' }],
      { signal: AbortSignal.any([timeout, connection]) },
    )
    return { ms: Date.now() - start, reply: redact(v.text, m).slice(0, 80) }
  } catch (e) {
    if (timeout.aborted) throw new HttpError(504, '测试超时，请检查接口地址和模型状态')
    if (connection.aborted) throw new HttpError(499, '已取消测试')
    throw e
  }
}
r.post('/llm-profiles/:id/test', async (req, res) => {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  res.json(await probe(model(req.params.id), controller.signal))
})
// An explicit pre-save test never changes the bound models. Only a byte-for-byte
// matching saved endpoint may use an existing credential without re-entry.
function preview(body: unknown) {
  const { profile_id, input } = z
    .object({ profile_id: z.string().uuid().optional(), input: ModelInput })
    .parse(body)
  if (profile_id) {
    const original = model(profile_id)
    if (input.api_key === undefined) {
      check(
        original.base_url === input.base_url || !original.api_key,
        '更改接口地址后，请重新填写密钥或选择清除原密钥',
      )
      input.api_key = original.api_key
    }
  }
  return input
}
r.post('/llm-profiles/search', async (req, res) => {
  const { query, profile_id, input } = z
    .object({
      query: z.string().trim().min(1).max(80),
      profile_id: z.string().uuid().optional(),
      input: z.object({
        web_search: SearchEngine,
        search_keys: SearchKeys.optional(),
        base_url: z.string().trim().max(2048).default(''),
        api_key: z.string().trim().max(4096).optional(),
        tavily_key: z.string().trim().max(4096).optional(),
      }),
    })
    .parse(req.body)
  const selected = selectedKeys(profile_id, input)
  if (profile_id) {
    const original = must<Row>('SELECT * FROM llm_profiles WHERE id=?', profile_id)
    // Refuse to reinterpret a third-party model credential as an official
    // DeepSeek key, even when trial settings differ from the stored profile.
    if (
      input.web_search === 'deepseek' &&
      !selected.deepseek &&
      input.api_key === undefined &&
      deepSeekOrigin(input.base_url)
    )
      check(input.base_url === original.base_url || !original.api_key, '更改接口地址后，请重新填写模型密钥')
    input.api_key ??= unseal(original.api_key)
  }
  input.search_keys = selected
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  res.json(await lookup(input, query, controller.signal))
})
r.post('/llm-profiles/test', async (req, res) => {
  const input = preview(req.body)
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const { ms } = await probe({ ...input, id: 'preview' }, controller.signal)
  res.json({ ms })
})
function templates() {
  return many<Template>('SELECT * FROM prompt_templates').map((t) => ({ ...t, is_custom: !!t.is_custom }))
}
r.get('/prompt-templates', (_, res) => {
  res.json(templates())
})
r.put('/prompt-templates', (req, res) => {
  const { template_key, content } = z
    .object({ template_key: z.string(), content: z.string().trim().min(1).max(60000) })
    .parse(req.body)
  check(Object.hasOwn(defaults, template_key), '未知模板')
  update('prompt_templates', { content, is_custom: 1, updated_at: now() }, 'template_key=?', template_key)
  res.json(templates())
})
r.post('/prompt-templates', (req, res) => {
  const key = z.string().parse(req.body.template_key)
  check(Object.hasOwn(defaults, key), '未知模板')
  update(
    'prompt_templates',
    { content: defaults[key].content, is_custom: 0, updated_at: now() },
    'template_key=?',
    key,
  )
  res.json(templates())
})
r.get('/settings', (_, res) => {
  res.json({ banned_phrases: parse(setting('banned_phrases', '[]')) })
})
r.put('/settings', (req, res) => {
  const words = z.array(z.string().trim().min(1).max(100)).max(300).parse(req.body.banned_phrases)
  setSetting('banned_phrases', json(words))
  res.json({ banned_phrases: words })
})
