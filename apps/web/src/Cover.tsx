import { useState, useEffect, useRef } from 'react'
import { request } from './api'
import type { Book } from '@weiwan/shared'

// Approximate the advance of Latin glyphs in em, with full-width CJK and punctuation.
function measure(text: string) {
  return Array.from(text).reduce(
    (sum, c) =>
      sum +
      (/[ ilIjt.,:!'|]/.test(c)
        ? 0.36
        : /[mwMW]/.test(c)
          ? 1
          : /[a-z0-9]/.test(c)
            ? 0.63
            : /[A-Z]/.test(c)
              ? 0.8
              : 1),
    0,
  )
}
function latinLines(title: string) {
  const lines: string[] = []
  const words = title.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/)
  let current = ''
  for (const word of words) {
    const next = current ? current + ' ' + word : word
    if (measure(next) <= 7.3) {
      current = next
      continue
    }
    if (current) lines.push(current)
    current = ''
    for (const letter of word) {
      if (measure(current + letter) > 7.3) {
        lines.push(current)
        current = ''
      }
      current += letter
    }
  }
  if (current) lines.push(current)
  if (lines.length > 3) return [...lines.slice(0, 2), lines[2] + '…']
  return lines
}

// Typeset the same jacket at every scale, including old Android WebViews.
// Prefer a natural pause when breaking a two-line title.
function titleLines(title: string) {
  if (/^[\x20-\x7e]+$/.test(title)) return latinLines(title.trim())
  const chars = Array.from(title.trim())
  if (chars.length <= 5) return [title]
  const text = chars.length > 18 ? [...chars.slice(0, 17), '…'] : chars
  const lines: string[] = []
  const punctuation = /[，、：。；！？—· ]/
  while (text.length > 0) {
    const n = Math.ceil(text.length / Math.ceil(text.length / 6))
    const pause = text.findIndex((x, i) => i >= n - 2 && i < 6 && punctuation.test(x))
    const take =
      text.length <= 6
        ? text.length
        : pause >= 0 && text.length - pause - 1 <= 6 * (Math.ceil(text.length / 6) - 1)
          ? pause + 1
          : n
    lines.push(text.splice(0, take).join(''))
  }
  return lines
}
export function bookMotif(book: Pick<Book, 'genre' | 'title'>) {
  const title = book.title + book.genre
  return /海|潮|岛|灯塔|邮|船|潜|港/.test(title)
    ? 1
    : /城市|街|小镇|车站|照片|底片|电台/.test(title)
      ? 2
      : /星|宇宙|未来|行星|科幻|太空/.test(title)
        ? 3
        : /林|森|树|野|雪|山间/.test(title)
          ? 4
          : Array.from(book.title).reduce((a, x) => (31 * a + x.charCodeAt(0)) >>> 0, 0) % 5
}

export function Cover({ book }: { book: Pick<Book, 'genre' | 'title' | 'cover'> & { id?: string } }) {
  const motif = book.cover && /^[0-4]$/.test(book.cover) ? Number(book.cover) : bookMotif(book)
  const ref = useRef<HTMLDivElement>(null)
  const [image, set] = useState<{ key: string; src: string }>()
  const preview = book.cover?.startsWith('data:image/jpeg;base64,') ? book.cover : undefined
  const key = book.id && book.cover?.length === 36 ? book.id + '/' + book.cover : ''
  useEffect(() => {
    if (!key || !ref.current) return
    const ctrl = new AbortController()
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void request<{ art: string | null }>('/books/' + book.id + '/cover', 'GET', undefined, ctrl.signal)
          .then(({ art }) => {
            if (art?.startsWith('data:image/jpeg;base64,') && !ctrl.signal.aborted) set({ key, src: art })
          })
          .catch(() => {})
      },
      { rootMargin: '240px' },
    )
    observer.observe(ref.current)
    return () => {
      observer.disconnect()
      ctrl.abort()
    }
  }, [key, book.id])
  const src = preview || (image?.key === key ? image.src : undefined)
  const lines = titleLines(book.title)
  const size = Math.min(lines.length === 3 ? 13 : 18, 76 / Math.max(1, ...lines.map(measure)))
  return (
    <div ref={ref} aria-hidden className={'cover cover' + motif}>
      {src ? (
        <img className="jacketPhoto" alt="" src={src} />
      ) : (
        <svg viewBox="0 0 100 143">
          {lines.map((line, i) => (
            <text key={i} x="54" y={13 + size * (1 + 1.42 * i)} fontSize={size} textAnchor="middle">
              {line}
            </text>
          ))}
          <path d="M82 113h10v23H82z" fill="#af3524" stroke="#f6d9a8" strokeWidth=".6" />
          <text x="87" y="123" fontSize="8" textAnchor="middle">
            未
          </text>
          <text x="87" y="132" fontSize="8" textAnchor="middle">
            完
          </text>
        </svg>
      )}
    </div>
  )
}
