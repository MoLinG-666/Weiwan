import { useLayoutEffect, useRef, useState } from 'react'
import { Check, CornerDownLeft, Dices, PenLine, SlidersHorizontal, Undo2 } from 'lucide-react'
import { voiceParts, type Preferences } from '@weiwan/shared'
import { WritingFields } from './Fields'
import { anotherIdea, undoKey } from './ideas'
import { genres } from './genreIdeas'
import { fmt } from './api'

export function DraftTitle() {
  return (
    <div className="draftTitle">
      <div>
        <h1>新书草稿</h1>
        <p>写一句你想看的故事。</p>
      </div>
      <img src="/inkling.webp" width="1000" height="610" alt="" draggable={false} />
    </div>
  )
}

type Props = {
  pref: Preferences
  change: (v: Partial<Preferences>) => void
  plan: () => void
}
export function IdeaSheet({ pref, change, plan }: Props) {
  const intro = useRef<HTMLTextAreaElement>(null)
  const options = useRef<HTMLDetailsElement>(null)
  const genreInput = useRef<HTMLInputElement>(null)
  const [original, setOriginal] = useState(() => sessionStorage.getItem(undoKey))
  function remember(value: string | null) {
    if (value === null) sessionStorage.removeItem(undoKey)
    else sessionStorage.setItem(undoKey, value)
    setOriginal(value)
  }
  const { user_premise: premise, genre } = pref
  const choice = genres.find((g) => g.name === genre)
  const example = choice?.example ?? genres[0].example
  const custom = !choice && !!genre

  // Keep the lines under the text even on WebViews without field-sizing.
  function resize() {
    const field = intro.current!
    const top = field.scrollTop
    field.style.height = 'auto'
    field.style.height = field.scrollHeight + 'px'
    field.scrollTop = top
  }
  useLayoutEffect(resize, [premise, example])
  useLayoutEffect(() => {
    const field = intro.current!
    let width = field.clientWidth
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) {
        width = field.clientWidth
        resize()
      }
    })
    observer.observe(field)
    document.fonts.addEventListener('loadingdone', resize)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', resize)
    }
  }, [])

  function useIdea(next: string) {
    if (original === null) remember(premise)
    change({ user_premise: next })
  }

  return (
    <>
      <section className="manuscript" aria-label="灵感稿纸">
        <div className="titleRow">
          <label className="sheetTitle" htmlFor="premise">
            核心灵感
          </label>
          <button
            type="button"
            className="drawIdea"
            onClick={() => useIdea(anotherIdea(premise, choice?.ideas))}
          >
            <Dices size={17} />
            换个灵感
          </button>
        </div>
        <textarea
          ref={intro}
          id="premise"
          rows={2}
          required
          autoFocus={window.matchMedia('(min-width: 900px) and (pointer: fine)').matches}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              plan()
            }
          }}
          maxLength={5000}
          placeholder={example}
          value={premise}
          onChange={(e) => {
            remember(null)
            change({ user_premise: e.target.value })
          }}
        />
        <div className="leafFoot">
          {!premise ? (
            <button type="button" onClick={() => useIdea(example)}>
              <CornerDownLeft size={15} />
              用这句
            </button>
          ) : original !== null ? (
            <button
              type="button"
              onClick={() => {
                change({ user_premise: original })
                remember(null)
              }}
            >
              <Undo2 size={15} />
              {original ? '还原我的灵感' : '撤销'}
            </button>
          ) : (
            <span>
              <Check size={14} />
              本窗口已暂存
            </span>
          )}
          <span>{premise.length} / 5000</span>
        </div>
      </section>
      <section className="quickGenres" aria-labelledby="genre-heading">
        <div className="titleRow">
          <h2 className="sheetTitle" id="genre-heading">
            故事题材
          </h2>
          <button
            type="button"
            className={'writeGenre' + (custom ? ' chosen' : '')}
            onClick={() => {
              const panel = options.current!
              panel.open = true
              const field = genreInput.current!
              field.focus({ preventScroll: true })
              field.scrollIntoView({ block: 'center' })
            }}
          >
            <PenLine size={15} />
            <span>{custom ? genre : '自定义'}</span>
          </button>
        </div>
        <div className="genrePlates">
          {genres.map(({ name }, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={genre === name}
              onClick={() => change({ genre: genre === name ? '' : name })}
            >
              <span
                className="genrePrint"
                aria-hidden="true"
                style={{ backgroundPositionX: (100 * i) / (genres.length - 1) + '%' }}
              />
              {name || '不限'}
              {genre === name && <Check className="pickMark" size={12} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </section>
      <details
        className="panel writingOptions"
        ref={options}
        onToggle={(e) => {
          const panel = e.currentTarget
          if (
            panel.open &&
            !panel.querySelector('input:focus') &&
            panel.getBoundingClientRect().top > innerHeight * 0.3
          ) {
            panel.scrollIntoView({
              block: 'start',
              behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            })
          }
        }}
        onInvalidCapture={() => {
          if (options.current) options.current.open = true
        }}
      >
        <summary>
          <span className="row optionsName">
            <SlidersHorizontal size={17} />
            创作偏好
          </span>
          <span className="optionsInfo">
            <i>{voiceParts(pref.pov_mode).label}</i>
            <i>每章约 {fmt(pref.target_chapter_words)} 字</i>
          </span>
        </summary>
        <WritingFields p={pref} change={change} genreRef={genreInput} />
      </details>
    </>
  )
}
