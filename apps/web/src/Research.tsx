import { Research, searchNames } from '@weiwan/shared'
import { Globe2, Copy, ChevronDown } from 'lucide-react'
import { notify } from './api'
import './research.css'

function readableURL(url: string) {
  try {
    if (
      url.startsWith('https://zh.wikipedia.org/wiki/') ||
      url.startsWith('https://zh.wikisource.org/wiki/')
    ) {
      return url.replace(/(?:%[EF][A-F\d](?:%[89AB][A-F\d]){2,3})+/gi, (segment) => {
        const value = decodeURIComponent(segment)
        return /^\p{Script=Han}+$/u.test(value) ? value : segment
      })
    }
  } catch {
    return url
  }
  return url
}

async function copySource(url: string, node: HTMLElement) {
  try {
    await navigator.clipboard.writeText(url)
    notify('已复制原文地址')
  } catch {
    const text = node.querySelector('code')
    if (text) {
      const range = document.createRange()
      range.selectNodeContents(text)
      const selection = getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      if (document.execCommand('copy')) {
        notify('已复制原文地址')
        return
      }
    }
    notify('请长按地址复制')
  }
}

export function Sources({ data, expanded = false }: { data: unknown; expanded?: boolean }) {
  const info = Research.safeParse(data).data
  if (!info || info.engine === 'off') return null
  const n = info.sources.length
  return (
    <details className="sourceList" open={expanded || info.status === 'failed'}>
      <summary>
        <Globe2 size={19} />
        <b>查阅资料</b>
        <span>
          {n
            ? n + ' 条来源'
            : info.status === 'failed'
              ? '未能联网'
              : info.status === 'empty'
                ? '没有结果'
                : '本次未查'}
        </span>
        <ChevronDown size={18} />
      </summary>
      <div className="researchSources">
        <p>
          {searchNames[info.engine]}
          {info.query ? ' · ' + info.query : ''}
        </p>
        <p className="note">{info.note}</p>
        {info.sources.map((s, i) => (
          <article key={s.url}>
            <h4>
              <span>{String(i + 1).padStart(2, '0')}</span>
              {s.title}
            </h4>
            <p>{s.excerpt}</p>
            <div className="sourceAddress">
              <code title={s.url}>{readableURL(s.url)}</code>
              <button
                type="button"
                aria-label={'复制来源 ' + (i + 1)}
                onClick={(e) => void copySource(s.url, e.currentTarget.parentElement!)}
              >
                <Copy size={16} />
                复制
              </button>
            </div>
          </article>
        ))}
      </div>
    </details>
  )
}
