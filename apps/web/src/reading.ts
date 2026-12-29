import { retryPositions, savePosition } from './bookmarks'
import { useMemo, useLayoutEffect, useEffect, useRef, useState } from 'react'
import {
  countWords,
  Role,
  roleNames,
  type Chapter,
  type Workspace,
  type StreamEvent,
  type Generation,
} from '@weiwan/shared'
import { request, msg, post, notify, report, useApp, go } from './api'
export type ReadingStyle = {
  indent?: boolean
  font: 'serif' | 'sans'
  size: number
  height: number
  width: number
  theme: 'paper' | 'white' | 'mist' | 'night'
}
export const initialStyle: ReadingStyle = {
  indent: true,
  font: 'serif',
  size: 20,
  height: 2,
  width: 740,
  theme: 'paper',
}
function getPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem('weiwan.reading') || '{}')
    const clamp = (x: unknown, min: number, max: number, fallback: number) =>
      typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback
    const style: ReadingStyle = {
      ...(saved.indent === false ? { indent: false } : {}),
      font: saved.font === 'sans' ? 'sans' : 'serif',
      theme:
        saved.theme === 'green'
          ? 'mist'
          : ['paper', 'white', 'mist', 'night'].includes(saved.theme)
            ? saved.theme
            : 'paper',
      size: clamp(saved.size, 14, 34, initialStyle.size),
      height: clamp(saved.height, 1.4, 2.8, initialStyle.height),
      width: clamp(saved.width, 490, 1040, initialStyle.width),
    }
    if (saved.theme === 'green') localStorage.setItem('weiwan.reading', JSON.stringify(style))
    return style
  } catch {
    return initialStyle
  }
}
export type ReaderState = ReturnType<typeof useReader>
export function useReader(bookId: string, immediate: boolean) {
  const profiles = useApp((s) => s.profiles)
  const loadingModels = useApp((s) => s.loading)
  const missing = useMemo(
    () =>
      loadingModels ? [] : Role.options.filter((role) => !profiles.some((p) => p.defaults.includes(role))),
    [profiles, loadingModels],
  )
  const [needed, setNeeded] = useState('')
  function models(roles: readonly Role[] = Role.options) {
    const state = useApp.getState()
    const unbound = roles.filter((role) => !state.profiles.some((p) => p.defaults.includes(role)))
    if (!unbound.length || state.loading) return true
    setNeeded(unbound.map((role) => roleNames[role]).join('、'))
    return false
  }
  const [work, setWork] = useState<Workspace>(),
    [chapter, setChapter] = useState<Chapter>()
  const [style, setStyle] = useState(getPrefs),
    [error, setError] = useState(''),
    [stage, setStage] = useState(''),
    [task, setTask] = useState(''),
    [busy, setBusy] = useState(false)
  const [pct, setPct] = useState(0),
    [live, setLive] = useState(''),
    [liveTitle, setLiveTitle] = useState<{ title: string; index: number }>()
  const lastSaved = useRef(''),
    current = useRef(''),
    serial = useRef(0),
    connection = useRef<AbortController>(),
    locked = useRef(false),
    restore = useRef<number | null>(null)
  const textRef = useRef<HTMLDivElement>(null)
  // A trip to model settings should not eat an unsent director's note. Scope
  // the draft to the original chapter AND timeline, including shared ancestors.
  const draftKey = 'weiwan.direction.' + bookId
  const [direction, setDirection] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey) || 'null')
      if (draft && typeof draft.key === 'string' && typeof draft.instruction === 'string')
        return {
          key: String(draft.key),
          instruction: String(draft.instruction).slice(0, 8000),
          global: !!draft.global,
        }
    } catch {
      /* Session storage is optional. */
    }
    return { key: '', instruction: '', global: false }
  })
  const directionKey = (work?.book.active_branch_id || '') + '/' + chapter?.id
  const instruction = direction.key === directionKey ? direction.instruction : ''
  const permanent = direction.key === directionKey && direction.global
  function direct(value: string, global: boolean) {
    setDirection({ key: directionKey, instruction: value, global })
  }
  function connect() {
    leave()
    try {
      if (instruction.trim()) sessionStorage.setItem(draftKey, JSON.stringify(direction))
      else sessionStorage.removeItem(draftKey)
    } catch {
      /* The user's book itself lives in SQLite. */
    }
    go('settings/models?book=' + bookId)
  }
  useEffect(() => {
    try {
      sessionStorage.removeItem(draftKey)
    } catch {
      /* Optional. */
    }
  }, [draftKey])
  const [liveBranch, setLiveBranch] = useState('')
  const [liveChapter, setLiveChapter] = useState('')
  function adjust(v: Partial<ReadingStyle>) {
    if (
      !busy &&
      chapter?.content &&
      restore.current === null &&
      (v.size || v.height || v.width || v.font || v.indent !== undefined)
    )
      restore.current = measure()
    const data = { ...style, ...v }
    try {
      localStorage.setItem('weiwan.reading', JSON.stringify(data))
    } catch {
      notify('排版已生效，当前浏览器无法记住偏好')
    }
    setStyle(data)
  }
  function savePos(id: string, branch: string, p: number) {
    if (!id || p < 0 || !Number.isFinite(p)) return
    const key = branch + '/' + id + '/' + p.toFixed(5)
    if (lastSaved.current === key) return
    lastSaved.current = key
    savePosition(id, branch, p)
  }
  // Use a reversible scroll fraction. The first screen is 0, and the prose end is 100%.
  function readingDistance() {
    const box = textRef.current?.getBoundingClientRect()
    const inset = innerWidth <= 800 ? 78 : 32
    return box ? Math.max(1, scrollY + box.bottom - innerHeight + inset) : 1
  }
  function measure() {
    return Math.min(1, Math.max(0, scrollY / readingDistance()))
  }
  useLayoutEffect(() => {
    if (!chapter || busy || !work || !chapter.content) return
    const branch = work.book.active_branch_id,
      id = chapter.id
    let timer = 0,
      frame = 0,
      last: number | undefined
    function save() {
      if (current.current !== id || locked.current || restore.current !== null || last === undefined) return
      savePos(id, branch, last)
    }
    function read() {
      frame = 0
      if (restore.current !== null || current.current !== id || locked.current) return
      last = measure()
      setPct(last)
      clearTimeout(timer)
      timer = window.setTimeout(save, 400)
    }
    function schedule() {
      if (!frame && restore.current === null) frame = requestAnimationFrame(read)
    }
    function flush() {
      if (frame && restore.current === null && textRef.current) {
        cancelAnimationFrame(frame)
        read()
      }
      save()
    }
    function visible() {
      if (document.hidden) flush()
    }
    if (restore.current !== null) {
      const p = restore.current
      restore.current = null
      window.scrollTo(0, Math.round(readingDistance() * p))
    }
    read()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visible)
      flush()
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [chapter, busy, work?.book.active_branch_id, style])
  function leave() {
    if (current.current && work && !locked.current && chapter?.content && restore.current === null) {
      const p = measure(),
        leaving = current.current
      savePos(leaving, work.book.active_branch_id, p)
      setWork(
        (w) =>
          w && {
            ...w,
            chapters: w.chapters.map((c) =>
              c.id === leaving ? { ...c, read_pct: Math.max(c.read_pct, p) } : c,
            ),
          },
      )
    }
  }
  async function show(id: string, position: number | null = 0, target?: Workspace) {
    const sequence = ++serial.current
    const c = id ? await request<Chapter>('/chapters/' + id) : undefined
    if (sequence !== serial.current) return false
    if (target) setWork(target)
    current.current = id
    restore.current = position
    if (position !== null) setPct(position)
    setChapter(c)
    if (!c?.content && position !== null) window.scrollTo(0, 0)
    return true
  }
  async function jump(id: string, position = 0) {
    if (locked.current) return
    leave()
    setError('')
    try {
      return await show(id, position)
    } catch (e) {
      setError(msg(e))
    }
  }
  async function refresh(id?: string, position: number | null = null) {
    const sequence = ++serial.current
    const w = await request<Workspace>('/books/' + bookId)
    if (sequence !== serial.current) return
    if (id !== undefined) await show(id, position, w)
    else if (current.current && w.chapters.some((c) => c.id === current.current))
      await show(current.current, position, w)
    else await show(w.chapters.find((c) => c.chapter_index === w.head_index)?.id || '', position, w)
    return w
  }
  async function openLine(id: string) {
    if (locked.current) return
    leave()
    locked.current = true
    const sequence = ++serial.current
    setError('')
    try {
      await retryPositions()
      const w = await post<Workspace>('/books/' + bookId + '/branches/' + id + '/activate')
      if (sequence !== serial.current) return
      await choose(w)
    } catch (e) {
      setError(msg(e))
      notify('时间线未能打开，请重新载入')
    } finally {
      locked.current = false
    }
  }
  async function choose(w: Workspace) {
    const b = w.book
    const writing = w.chapters.find((c) => c.status !== 'completed' && c.status !== 'planned')
    const read = w.chapters.find((c) => c.chapter_index === b.progress_index && c.status === 'completed')
    const c = writing || read || w.chapters.find((c) => c.chapter_index === w.head_index)
    return show(c?.id || '', c?.chapter_index === b.progress_index ? b.progress_pct : 0, w)
  }
  async function stream(path: string, body: unknown = {}, listen = false, savedEdition = false) {
    if (locked.current) return
    if (!listen) {
      const archiveOnly =
        savedEdition ||
        path.includes('/excerpt-rewrite/confirm/') ||
        (path.includes('/resume/') && chapter?.status === 'archive_failed')
      if (!models(archiveOnly ? ['archivist'] : Role.options)) return
    }
    if (!listen) leave()
    locked.current = true
    setBusy(true)
    setError('')
    setStage('正在连接')
    setLive('')
    setTask('')
    setLiveTitle(undefined)
    const controller = new AbortController()
    connection.current = controller
    setLiveBranch('')
    let paint = 0
    const updateText = () => {
      if (!paint)
        paint = requestAnimationFrame(() => {
          paint = 0
          if (!controller.signal.aborted) setLive(text)
        })
    }
    let id = '',
      final = false,
      text = '',
      activeTask = '',
      attempt = 0
    try {
      while (!final) {
        try {
          const response = await fetch('/api' + path, {
            signal: controller.signal,
            method: listen ? 'GET' : 'POST',
            headers: listen ? {} : { 'Content-Type': 'application/json' },
            body: listen ? undefined : JSON.stringify(body),
          })
          if (!response.ok || !response.body) {
            const data = await response.json().catch(() => ({}))
            if (listen && response.status === 409) {
              final = true
              break
            }
            throw Error(data.error || '无法连接创作任务')
          }
          const reader = response.body.getReader(),
            decoder = new TextDecoder()
          let rest = ''
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            rest += decoder.decode(value, { stream: true })
            const lines = rest.split('\n')
            rest = lines.pop()!
            for (const ln of lines) {
              if (!ln.startsWith('data:')) continue
              const event = JSON.parse(ln.slice(5)) as StreamEvent
              if (event.type === 'stage') {
                setStage(event.stage)
                activeTask = event.task_id
                setTask(activeTask)
              }
              if (event.type === 'ready') {
                if (!id && event.chapter_id !== current.current) window.scrollTo(0, 0)
                id = event.chapter_id
                text = event.content
                setLiveBranch(event.branch_name || '')
                setLiveChapter(id)
                setLiveTitle({ title: event.title, index: event.chapter_index })
              }
              if (event.type === 'text') text += event.text
              if (event.type === 'failure') {
                final = true
                setError(event.message)
              }
              if (event.type === 'finished') {
                id = event.chapter_id
                final = true
              }
            }
            updateText()
          }
          if (!final) throw Error('与本地服务的连接中断')
        } catch (e) {
          if (controller.signal.aborted) return
          if (!activeTask || attempt++ >= 3) throw e
          setStage('正在重新连接')
          await new Promise((r) => setTimeout(r, 450 * attempt))
          listen = true
          path = '/tasks/' + activeTask + '/stream'
        }
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(msg(e))
    } finally {
      cancelAnimationFrame(paint)
      if (!controller.signal.aborted) {
        setLive(text)
        try {
          const w = await request<Workspace>('/books/' + bookId)
          setWork(w)
          const ref =
            w.chapters.find((c) => c.id === id) ||
            w.chapters.find((c) => c.id === current.current) ||
            w.chapters.find((c) => c.chapter_index === w.head_index)
          await show(ref?.id || '', null)
        } catch (e) {
          setError(msg(e))
        }
        locked.current = false
        setBusy(false)
        setStage('')
        setTask('')
        setLiveTitle(undefined)
        setLiveBranch('')
        setLiveChapter('')
      }
    }
  }
  function next(intent: Partial<Generation> = {}) {
    if (!work) return
    return stream('/books/' + bookId + '/chapters/next/stream', {
      interventionText: instruction,
      scope: permanent ? 'global_arc' : 'next_chapter',
      ...intent,
      expectedBranchId: work.book.active_branch_id,
      expectedHeadId: work.chapters.find((c) => c.chapter_index === work.head_index)?.id || null,
    })
  }
  async function start() {
    setError('')
    const run = ++serial.current
    try {
      await retryPositions()
      const w = await request<Workspace>('/books/' + bookId)
      if (run !== serial.current) return
      document.title = w.book.title + ' · 未完书局'
      if (w.task) {
        setWork(w)
        await stream('/tasks/' + w.task.id + '/stream', {}, true)
        return
      }
      if (!(await choose(w))) return
      if (immediate && !w.head_index && w.chapters[0]?.status === 'planned') {
        history.replaceState(null, '', '#/book/' + bookId)
        await stream('/books/' + bookId + '/chapters/next/stream', {
          expectedBranchId: w.book.active_branch_id,
          expectedHeadId: null,
        })
      }
    } catch (e) {
      setError(msg(e))
    }
  }
  useEffect(() => {
    void start()
    return () => {
      connection.current?.abort()
      serial.current++
    }
  }, [bookId])
  function stop() {
    if (task) void post('/tasks/' + task + '/stop').catch(report)
  }
  async function discard() {
    if (!chapter) return
    try {
      await post('/chapters/' + chapter.id + '/discard')
      setError('')
      await refresh(work?.chapters.find((c) => c.chapter_index === work.head_index)?.id || '', 0)
      notify('已放弃未完成的草稿')
    } catch (e) {
      report(e)
    }
  }
  const content = busy && liveTitle ? live : chapter?.content || ''
  const title = busy && liveTitle ? liveTitle.title : chapter?.title || ''
  const index = busy && liveTitle ? liveTitle.index : chapter?.chapter_index || 0
  return {
    connect,
    missing,
    needed,
    setNeeded,
    models,
    work,
    chapter,
    style,
    adjust,
    pct,
    stage,
    task,
    busy,
    error,
    setError,
    textRef,
    content,
    title,
    index,
    words: useMemo(() => countWords(content), [content]),
    start,
    show,
    refresh,
    jump,
    openLine,
    next,
    stream,
    stop,
    discard,
    setWork,
    instruction,
    permanent,
    direct,
    liveBranch,
    liveChapter,
  }
}
