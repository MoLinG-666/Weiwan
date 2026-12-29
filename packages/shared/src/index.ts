import { z } from 'zod'
export { z }
export * from './narration.js'
export const Effort = z.enum(['auto', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
export const Protocol = z.enum(['auto', 'standard', 'deepseek', 'qwen'])
export const SearchEngine = z.enum([
  'off',
  'wiki',
  'wikisource',
  'wikidata',
  'crossref',
  'tavily',
  'bocha',
  'zhipu',
  'sogou',
  'quark',
  'deepseek',
  'brave',
  'exa',
])
export type SearchEngine = z.infer<typeof SearchEngine>
export const searchNames: Record<SearchEngine, string> = {
  off: '关闭',
  wiki: '中文维基百科',
  wikisource: '维基文库',
  wikidata: '维基数据',
  crossref: 'Crossref',
  bocha: '博查搜索',
  zhipu: '智谱搜索',
  sogou: '搜狗搜索',
  quark: '夸克搜索',
  deepseek: 'DeepSeek 搜索',
  tavily: 'Tavily 搜索',
  brave: 'Brave 搜索',
  exa: 'Exa 搜索',
}
// Provider IDs, unlike search choices, identify a credential boundary.
export const SearchProvider = z.enum(['tavily', 'bocha', 'zhipu', 'deepseek', 'brave', 'exa'])
export type SearchProvider = z.infer<typeof SearchProvider>
export const providerNames: Record<SearchProvider, string> = {
  tavily: 'Tavily',
  bocha: '博查',
  zhipu: '智谱',
  deepseek: 'DeepSeek',
  brave: 'Brave',
  exa: 'Exa',
}
export function searchProvider(engine: SearchEngine): SearchProvider | undefined {
  switch (engine) {
    case 'off':
    case 'wiki':
    case 'wikisource':
    case 'wikidata':
    case 'crossref':
      return undefined
    case 'sogou':
    case 'quark':
      return 'zhipu'
    default:
      return engine
  }
}
export const SearchKeys = z.record(SearchProvider, z.string().trim().max(4096))
export type SearchKeys = z.infer<typeof SearchKeys>
export const effortNames = {
  auto: '跟随模型',
  none: '关闭思考',
  minimal: '极轻',
  low: '轻度',
  medium: '均衡',
  high: '深入',
  xhigh: '超高',
  max: '最高',
}
export function thinkingProtocol(url: string, model: string, protocol: z.infer<typeof Protocol> = 'auto') {
  if (protocol !== 'auto') return protocol
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {}
  if (host === 'api.deepseek.com' || /deepseek/i.test(model)) return 'deepseek'
  if (/dashscope|aliyuncs\.com$/.test(host) || /qwen/i.test(model)) return 'qwen'
  return 'standard'
}
export function effortOptions(protocol: ReturnType<typeof thinkingProtocol>): z.infer<typeof Effort>[] {
  if (protocol === 'qwen') return ['auto', 'none', 'high']
  if (protocol === 'deepseek') return ['auto', 'none', 'high', 'max']
  return Effort.options
}
export function effortTitle(effort: z.infer<typeof Effort>, protocol: string | undefined) {
  if (protocol === 'qwen' && effort === 'high') return '开启思考'
  return effortNames[effort] || '跟随模型'
}
export function deepSeekOrigin(url: string) {
  try {
    const u = new URL(url)
    return (
      u.protocol === 'https:' &&
      u.origin === 'https://api.deepseek.com' &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash
    )
  } catch {
    return false
  }
}
export const Research = z.object({
  engine: SearchEngine,
  query: z.string().max(100),
  status: z.enum(['found', 'skipped', 'empty', 'failed', 'limited']),
  note: z.string().max(220),
  checked_at: z.string().max(50),
  sources: z
    .array(
      z.object({
        title: z.string().max(180),
        url: z
          .string()
          .max(2048)
          .url()
          .regex(/^https?:\/\//i),
        excerpt: z.string().max(430),
      }),
    )
    .max(4),
})
export type Research = z.infer<typeof Research>
export const Role = z.enum(['writer', 'planner', 'archivist'])
export type Role = z.infer<typeof Role>
export const roleNames = { writer: '执笔', planner: '编剧', archivist: '归档' }
export const categoryNames = {
  character: '角色',
  location: '地点',
  faction: '势力',
  item: '物品与技能',
  rule: '世界规则',
  foreshadowing: '伏笔',
}
export const Category = z.enum(['character', 'location', 'faction', 'item', 'rule', 'foreshadowing'])
export type Category = z.infer<typeof Category>
const line = z.string().trim().min(1, '不能为空').max(500)
const notes = z.string().max(60000)
const required = notes.trim().min(1, '不能为空')
const list = z.array(line).max(100)
// Leave space for input and keep token counts within a signed 32-bit API field.
export const tokenLimits = {
  minOutput: 256,
  minContext: 2048,
  maxContext: 2_147_483_647,
  minInput: 513,
} as const
export const maxOutput = tokenLimits.maxContext - tokenLimits.minInput
export const ModelInput = z
  .object({
    name: line,
    base_url: z
      .string()
      .trim()
      .url('请填写完整地址')
      .max(2048)
      .refine((s) => {
        try {
          const u = new URL(s)
          return (
            ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && !u.hash && !u.search
          )
        } catch {
          return false
        }
      }, '仅支持不带凭据或查询参数的 HTTP(S) 地址'),
    api_key: z.string().trim().max(4096).optional(),
    model_name: line,
    roles: z
      .array(Role)
      .min(1, '至少选择一个职责')
      .max(3)
      .transform((x) => [...new Set(x)]),
    temperature: z.number().min(0).max(2),
    top_p: z.number().gt(0).max(1),
    max_tokens: z.number().int('请填写整数').min(tokenLimits.minOutput).max(maxOutput),
    context_limit: z.number().int('请填写整数').min(tokenLimits.minContext).max(tokenLimits.maxContext),
    json_mode: z.boolean().default(true),
    reasoning_effort: Effort.default('auto'),
    reasoning_protocol: Protocol.default('auto'),
    web_search: SearchEngine.default('off'),
    search_keys: SearchKeys.optional(),
    tavily_key: z.string().trim().max(4096).optional(), // 1.5 clients
  })
  .refine(
    (o) =>
      effortOptions(thinkingProtocol(o.base_url, o.model_name, o.reasoning_protocol)).includes(
        o.reasoning_effort,
      ),
    { message: '请重新选择当前接口支持的思考强度', path: ['reasoning_effort'] },
  )
  .refine((o) => o.context_limit - o.max_tokens >= tokenLimits.minInput, {
    message: '请增大上下文窗口或降低最大输出，至少为输入留出 513 个 Token',
    path: ['context_limit'],
  })
export type ModelInput = z.infer<typeof ModelInput>
export type Profile = Omit<ModelInput, 'api_key' | 'tavily_key' | 'search_keys'> & {
  id: string
  has_key: boolean
  has_tavily_key: boolean
  saved_search_keys: SearchProvider[]
  defaults: Role[]
  environment: boolean
}
export const Preferences = z.object({
  user_premise: required.refine((x) => x.length <= 5000, '灵感请控制在 5000 字以内'),
  genre: z.string().max(100).default(''),
  tone_tags: list.default([]),
  pov_mode: line.default('自由叙事'),
  target_chapter_words: z.number().int().min(300).max(20000).default(3000),
  style_guide: notes.default(''),
  style_samples: z.array(notes).max(3).default([]),
  banned_phrases: list.default([]),
})
export type Preferences = z.infer<typeof Preferences>
const Identity = z.object({
  name: line,
  aliases: list.default([]),
  keywords: list.default([]),
  static_profile: required,
  dynamic_state: notes.default(''),
  always_include: z.boolean().default(false),
})
export const Beat = z.object({
  chapter_title: line,
  scene_opening: notes.default(''),
  core_conflict: required,
  featured_characters: list,
  beats: z.array(required).min(3).max(5),
  foreshadowing_to_payoff: list.default([]),
  foreshadowing_to_plant: list.default([]),
  pacing_and_tone: notes.default(''),
})
export type Beat = z.infer<typeof Beat>
export const Genesis = z.object({
  title: line,
  title_candidates: list.default([]),
  synopsis: required,
  master_outline: required,
  world_rules: z.array(Identity).min(3).max(5),
  initial_characters: z.array(Identity).min(3).max(5),
  first_volume: z.object({
    title: line,
    outline: required,
    end_chapter: z.number().int().min(3).max(500).default(12),
  }),
  initial_chapters: z.array(Beat).length(3),
})
export type Genesis = z.infer<typeof Genesis>
export const Confirm = z.object({ preferences: Preferences, draft: Genesis })
export const LoreInput = Identity.extend({
  static_profile: notes.default(''),
  category: Category,
  status: z.enum(['active', 'resolved', 'archived']).default('active'),
  user_locked: z.boolean().default(false),
  knowledge: z.array(line).max(20000).default([]),
})
export type LoreInput = z.infer<typeof LoreInput>
export type Lore = LoreInput & {
  id: string
  first_seen_chapter_id: string | null
  last_updated_chapter_id: string | null
  updated_at: string
}
export const BranchOption = z.object({ title: line, teaser: line, style_tag: line, planner_hint: required })
export type Option = z.infer<typeof BranchOption> & { id: string; selected: boolean }
export const FollowUps = z.object({ next_branch_options: z.array(BranchOption).length(3) })
export const Archive = FollowUps.extend({
  chapter_summary: required,
  timeline_marker: line,
  character_updates: z.array(
    z.object({
      id: z.string().optional(),
      name: line,
      dynamic_state: required,
      knowledge_gained: list.default([]),
    }),
  ),
  new_lore_entries: z.array(
    Identity.extend({
      category: Category.exclude(['foreshadowing']),
      knowledge: z.array(line).max(20000).default([]),
    }),
  ),
  foreshadowing_updates: z.object({
    planted: z.array(Identity),
    resolved: z.array(z.object({ id: z.string().optional(), name: line, resolution_note: required })),
  }),
  consistency_warnings: z.array(required),
  events: z
    .array(z.object({ event: required, cause: notes.default(''), witnesses: list.default([]) }))
    .default([]),
})
export type Archive = z.infer<typeof Archive>
export const CoverArt = z
  .string()
  .max(900000)
  .refine(
    (v) =>
      /^[0-4]$/.test(v) || (/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(v) && v.length % 4 === 3),
    '请使用有效的 JPEG 封面',
  )
export * from './studio.js'
export type Book = Preferences & {
  cover?: string | null
  master_outline: string
  id: string
  title: string
  synopsis: string
  created_at: string
  updated_at: string
  auto_prefetch_enabled: boolean
  spoiler_shield_enabled: boolean
  active_branch_id: string
  chapter_count: number
  word_count: number
  progress_index: number
  progress_pct: number
  latest_title: string
  branch_name: string
}
// Public shelf summaries omit private writing preferences, samples and future outlines.
export type ShelfBook = Pick<
  Book,
  | 'id'
  | 'cover'
  | 'title'
  | 'synopsis'
  | 'genre'
  | 'tone_tags'
  | 'active_branch_id'
  | 'branch_name'
  | 'chapter_count'
  | 'word_count'
  | 'updated_at'
  | 'created_at'
  | 'progress_index'
  | 'progress_pct'
  | 'latest_title'
> & {
  progress_title: string
  last_read_at: string
  draft_status: Status | null
  sample: 'Tide' | 'Tomorrow' | null
  clipping_count: number
  branch_count: number
}
export type Branch = {
  id: string
  name: string
  fork_index: number
  head_chapter_id: string | null
  parent_id: string | null
  created_at: string
}
export type Volume = {
  id: string
  volume_index: number
  title: string
  outline: string
  start_chapter: number
  end_chapter: number
  status: 'planning' | 'ongoing' | 'completed'
  digest_summary: string
}
export type Status =
  'planned' | 'generating' | 'paused' | 'archiving' | 'failed' | 'archive_failed' | 'completed'
export type ChapterRef = {
  id: string
  branch_id: string
  chapter_index: number
  volume_index: number
  title: string
  word_count: number
  status: Status
  read_pct: number
  updated_at: string
  parent_chapter_id: string | null
}
export type Chapter = ChapterRef & {
  content: string
  summary: string
  timeline_marker: string
  beat_sheet: Beat
  warnings: string[]
  events: Archive['events']
  options: Option[]
  error: string
  revision: number
}
export type Passage = {
  id: string
  title: string
  chapter_index: number
  before: string
  match: string
  after: string
}
export type PassagePage = { items: Passage[]; more: boolean }
export type LorePage = {
  items: Lore[]
  counts: Partial<Record<Category, number>>
  total: number
  offset: number
}
export type Workspace = {
  book: Book
  branches: Branch[]
  volumes: Volume[]
  chapters: ChapterRef[]
  head_index: number
  lore_count: number
  task?: Task
}
export type Task = { id: string; chapter_id: string; stage: string; kind: string; status: string }
export type Template = { template_key: string; name: string; content: string; is_custom: boolean }
export type Activity = {
  id: string
  chapter_id: string
  chapter_index: number
  batch_id: string
  action: string
  target_type: string
  target_id: string
  before: Lore | null
  after: Lore | null
  rolled_back: boolean
  created_at: string
}
export type Outline = {
  master_outline: string
  volumes: Volume[]
  chapters: { id: string; chapter_index: number; beat_sheet: Beat }[]
  goals: { id: string; instruction: string }[]
  digests: { start_chapter: number; end_chapter: number; summary: string }[]
}
export const labels = {
  planned: '待写',
  generating: '创作中',
  paused: '已暂停',
  archiving: '归档中',
  failed: '未完成',
  archive_failed: '待归档',
  completed: '已完成',
}
export const countWords = (s: string) => Array.from(s.replace(/\s/g, '')).length
export const splitTags = (s: string) =>
  s
    .split(/[,，、\n]+/)
    .map((t) => t.trim())
    .filter(Boolean)
export function chapterName(title: string) {
  return (
    title.replace(/^\s*第[〇零一二三四五六七八九十百千万两0-9]+[章节回][ ：:、.·－—-]*/, '').trim() || title
  )
}
export const Generation = z.object({
  branchOptionId: z.string().uuid().optional(),
  interventionText: z.string().trim().max(8000).default(''),
  scope: z.enum(['next_chapter', 'global_arc', 'paragraph_fork']).default('next_chapter'),
  expectedBranchId: z.string().uuid().optional(),
  expectedHeadId: z.string().uuid().nullable().optional(),
  prefetch: z.boolean().default(false),
})
export type Generation = z.infer<typeof Generation>
export type Snapshot = {
  research?: Research
  thinking?: z.infer<typeof Effort>
  thinking_protocol?: ReturnType<typeof thinkingProtocol>
  layers: { name: string; priority: number; tokens: number; original_tokens: number; content: string }[]
  hits: { id: string; name: string; reason: string }[]
  model: string
  created_at: string
  budget: number
  input_estimate: number
  output_limit: number
  messages: { role: string; content: string }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  checkpoints?: { written: number; target: number; input_estimate: number }[]
  attempts?: number
}
export type StreamEvent =
  | { type: 'stage'; stage: string; chapter_id: string; task_id: string }
  | { type: 'text'; text: string }
  | {
      type: 'ready'
      chapter_id: string
      branch_id: string
      branch_name?: string
      content: string
      title: string
      chapter_index: number
    }
  | { type: 'finished'; chapter_id: string }
  | { type: 'failure'; message: string; chapter_id: string }
export const SelectionInput = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  excerpt: z.string().min(1).max(30000),
  revision: z.number().int().min(1),
  branch_id: z.string().uuid(),
})
export type Selected = z.infer<typeof SelectionInput>
export type Clipping = Selected & {
  id: string
  chapter_id: string
  chapter_index: number
  title: string
  created_at: string
}
export type ClippingPage = { items: Clipping[]; more: boolean; total: number }
export type Revision = {
  title?: string
  id: string
  version_number: number
  reason: string
  created_at: string
  content: string
}
