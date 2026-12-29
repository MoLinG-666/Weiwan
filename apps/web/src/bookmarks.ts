import { notify } from './api'

type Position = { branch_id: string; id: string; pct: number; saved_at: number }
const prefix = 'weiwan.pending.'
const inFlight = new Map<string, { value: Position; done: Promise<void> }>()
let last = 0
let warned = false
function stored(branch: string) {
  try {
    const record = JSON.parse(localStorage.getItem(prefix + branch) || 'null') as Position | null
    if (
      record &&
      record.branch_id === branch &&
      typeof record.id === 'string' &&
      Number.isFinite(record.saved_at) &&
      record.pct >= 0 &&
      record.pct <= 1
    )
      return record
  } catch {
    /* Storage can be unavailable in a private window. */
  }
  return undefined
}
function forget(p: Position) {
  try {
    if (stored(p.branch_id)?.saved_at === p.saved_at) localStorage.removeItem(prefix + p.branch_id)
  } catch {
    /* Database saves also work without the local retry buffer. */
  }
}
// Retain only the newest unsent position per timeline. A late pagehide must
// neither replace a newer read nor mark another branch as active.
async function persist(p: Position) {
  const branch = p.branch_id
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch('/api/chapters/' + encodeURIComponent(p.id) + '/progress', {
      signal: controller.signal,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
      keepalive: true,
    })
    if (!res.ok && ![400, 404, 409].includes(res.status)) throw Error()
    forget(p)
    if (warned && res.ok) {
      warned = false
      notify('阅读进度已重新保存')
    }
  } catch {
    if (!warned && inFlight.get(branch)?.value === p) {
      warned = true
      notify(stored(branch) ? '进度已暂存，恢复连接后重试' : '进度保存失败，请检查本机服务')
    }
  } finally {
    clearTimeout(timeout)
    if (inFlight.get(branch)?.value === p) inFlight.delete(branch)
  }
}
function send(p: Position) {
  const done = persist(p)
  inFlight.set(p.branch_id, { value: p, done })
  return done
}
export function savePosition(id: string, branch: string, pct: number) {
  const record = { id, branch_id: branch, pct, saved_at: Math.max(Date.now(), last + 1) }
  last = record.saved_at
  try {
    localStorage.setItem(prefix + branch, JSON.stringify(record))
  } catch {
    /* Send directly. */
  }
  void send(record)
}
export function retryPositions() {
  const pending = [...inFlight.values()].map(({ done }) => done)
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const branch = key.slice(prefix.length)
      const p = stored(branch)
      if (p && p.saved_at > (inFlight.get(branch)?.value.saved_at ?? 0)) pending.push(send(p))
    }
  } catch {
    /* Nothing buffered. */
  }
  return Promise.all(pending)
}
window.addEventListener('online', () => void retryPositions())
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void retryPositions()
})
