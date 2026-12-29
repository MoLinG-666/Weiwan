import { useEffect, useRef, useState } from 'react'
import type { ReaderState } from './reading'
import { del, post, request, msg } from './api'
type State = { status: 'working' | 'ready' | 'idle' | 'failed'; error?: string }
export function usePrefetch(r: ReaderState, enabled: boolean, intervened: boolean) {
  const [state, set] = useState<State>({ status: 'idle' })
  const started = useRef(false)
  const b = r.work?.book,
    c = r.chapter
  const start = !!(enabled && b?.auto_prefetch_enabled && c && r.pct > 0.88 && !intervened && !r.busy)
  const path = '/books/' + b?.id + '/prefetch'
  useEffect(() => {
    if (!b || !c || !enabled || !b.auto_prefetch_enabled || r.busy) {
      set({ status: 'idle' })
      return
    }
    if (intervened || !start) {
      if (started.current && intervened) {
        void del(path).catch(() => {})
        set({ status: 'idle' })
      }
      return
    }
    let alive = true,
      timer: number
    const poll = async (initial = false) => {
      try {
        const result = initial
          ? await post<State>(path, { expectedHeadId: c.id, expectedBranchId: b.active_branch_id })
          : await request<State>(path)
        if (!alive) return
        set(result)
        if (result.status === 'working') timer = window.setTimeout(() => void poll(), 1700)
      } catch (e) {
        if (alive) set({ status: 'failed', error: msg(e) })
      }
    }
    timer = window.setTimeout(() => {
      started.current = true
      void poll(true)
    }, 2300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [start, enabled, intervened, path, b?.auto_prefetch_enabled, c?.id, b?.active_branch_id, r.busy])
  return state
}
