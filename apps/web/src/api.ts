import { create } from 'zustand'
import type { Profile } from '@weiwan/shared'
export const msg = (e: unknown) => (e instanceof Error ? e.message : '请求未成功，请重试')
export async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/api' + path, {
    method,
    signal,
    headers: method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw Error(data?.error || '本地服务暂时不可用 (' + res.status + ')')
  return data as T
}
export const post = <T>(path: string, body: unknown = {}, signal?: AbortSignal) =>
  request<T>(path, 'POST', body, signal)
export const put = <T>(path: string, body: unknown) => request<T>(path, 'PUT', body)
export const del = <T>(path: string) => request<T>(path, 'DELETE')
export function go(path: string) {
  location.hash = '#/' + path
}
type Store = {
  route: string
  profiles: Profile[]
  loading: boolean
  message: string
  refresh: () => Promise<void>
  notify: (s: string) => void
}
let timeout: number
export const useApp = create<Store>((set) => ({
  route: location.hash.slice(2),
  profiles: [],
  loading: true,
  message: '',
  async refresh() {
    try {
      set({ profiles: await request<Profile[]>('/llm-profiles') })
    } finally {
      set({ loading: false })
    }
  },
  notify: (message) => {
    window.clearTimeout(timeout)
    set({ message })
    timeout = window.setTimeout(() => set({ message: '' }), 4800)
  },
}))
window.addEventListener('hashchange', () => {
  useApp.setState({ route: location.hash.slice(2) })
})
export const notify = (s: string) => useApp.getState().notify(s)
export function report(e: unknown) {
  notify(msg(e))
}
export const fmt = (n: number) => n.toLocaleString('zh-CN')
export function date(s: string) {
  return new Date(s).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
