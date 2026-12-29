import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import { IconBtn, Woodcut } from './ui'
import './choice.css'

type Item = { value: string; label: string; note?: string; tag?: string; icon?: ReactNode }
type Props = {
  name: string
  value: string
  items: Item[]
  pick: (value: string) => void
  filters?: { label: string; values: string[] }[]
  placeholder?: string
  disabled?: boolean
  className?: string
  leading?: ReactNode
  plate?: 'books' | 'pen' | 'fork' | 'post' | 'archive' | 'lamp'
}

// Keep each menu next to its trigger in the DOM, including inside a reader drawer.
// showModal lifts it above clipping ancestors without losing the current paper theme.
export function Choice({
  name,
  value,
  items,
  pick,
  filters,
  placeholder = '请选择',
  disabled,
  className = '',
  leading,
  plate = 'books',
}: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const current = items.find((i) => i.value === value)
  const drag = useRef<{ id: number; y: number }>()
  const [query, search] = useState('')
  const [filter, setFilter] = useState(0)
  const visible =
    filter && filters
      ? items.filter((i) => filters[filter - 1].values.includes(i.value))
      : query.trim()
        ? items.filter((i) =>
            [i.label, i.note, i.tag].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
          )
        : items
  const selected = Math.max(
    0,
    visible.findIndex((i) => i.value === value),
  )
  function focusOption(index: number) {
    const node = list.current?.querySelectorAll('button')[index]
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'nearest' })
  }
  useLayoutEffect(() => {
    if (!open) return
    const sheet = dialog.current!
    const button = trigger.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sheet.showModal()
    focusOption(selected)
    return () => {
      sheet.close()
      document.body.style.overflow = overflow
      if (button.isConnected) button.focus({ preventScroll: true })
    }
  }, [open])
  function close() {
    setOpen(false)
    search('')
    setFilter(0)
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={name}
        disabled={disabled || !items.length}
        className={'choiceTrigger ' + className}
        value={value}
        title={name + ' · ' + (current?.label ?? placeholder)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {leading}
        <span>
          {current?.label ?? placeholder}
          {!filters && current?.tag && <em> · {current.tag}</em>}
        </span>
        <ChevronDown className="choiceArrow" size={19} />
      </button>
      {open && (
        <dialog
          ref={dialog}
          className={
            'choiceSheet' + (items.length >= 8 ? ' choiceIndex' : '') + (filters ? ' choiceFiltered' : '')
          }
          aria-label={name}
          onCancel={(e) => {
            e.preventDefault()
            e.stopPropagation()
            close()
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              close()
            }
          }}
        >
          <div className="choicePage">
            <div
              className="choiceHead"
              onPointerDown={(e) => {
                if (
                  e.pointerType !== 'touch' ||
                  (e.target as Element).closest('button') ||
                  !matchMedia('(max-width:680px)').matches
                )
                  return
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = { id: e.pointerId, y: e.clientY }
              }}
              onPointerMove={(e) => {
                if (drag.current?.id !== e.pointerId || !dialog.current) return
                dialog.current.style.transform =
                  'translateY(' + Math.max(0, e.clientY - drag.current.y) + 'px)'
              }}
              onPointerUp={(e) => {
                if (drag.current?.id !== e.pointerId || !dialog.current) return
                if (e.clientY - drag.current.y > 54) close()
                dialog.current.style.transform = ''
                drag.current = undefined
              }}
              onLostPointerCapture={() => {
                drag.current = undefined
                if (dialog.current) dialog.current.style.transform = ''
              }}
            >
              <h2 className="ribbon">{name}</h2>
              <Woodcut name={plate} />
              <IconBtn label="关闭选项" onClick={close}>
                <X />
              </IconBtn>
            </div>
            {filters && (
              <div className="choiceFilters" role="group" aria-label="筛选搜索服务">
                {['全部 ' + (items.length - 1), ...filters.map((f) => f.label)].map((title, n) => (
                  <button
                    type="button"
                    key={title}
                    aria-pressed={filter === n}
                    onClick={() => {
                      setFilter(n)
                      if (list.current) list.current.scrollTop = 0
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault()
                        focusOption(0)
                      }
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
            )}
            {!filters && items.length > 9 && (
              <input
                type="search"
                className="filterChoices"
                value={query}
                onChange={(e) => search(e.target.value)}
                aria-label="筛选选项"
                placeholder="输入关键词查找"
                onKeyDown={(e) => {
                  if (!e.nativeEvent.isComposing && (e.key === 'Enter' || e.key === 'ArrowDown')) {
                    e.preventDefault()
                    focusOption(0)
                  }
                }}
              />
            )}
            <div className="choiceList" id={id} aria-label={name} role="listbox" ref={list}>
              {visible.map(({ value: key, label, note, icon, tag }, n) => (
                <button
                  type="button"
                  role="option"
                  key={key}
                  aria-selected={key === value}
                  aria-label={label}
                  aria-description={[tag, note].filter(Boolean).join('，') || undefined}
                  tabIndex={n === selected ? 0 : -1}
                  onKeyDown={(e) => {
                    const last = visible.length - 1
                    const columns = filters && matchMedia('(min-width: 820px)').matches ? 2 : 1
                    const firstWide = columns === 2 && visible.length % 2 === 1
                    const next = {
                      ...(columns === 2 && {
                        ArrowRight: Math.min(last, n + 1),
                        ArrowLeft: Math.max(0, n - 1),
                      }),
                      ArrowDown: firstWide && !n ? Math.min(last, 1) : Math.min(last, n + columns),
                      ArrowUp: Math.max(0, n - columns),
                      Home: 0,
                      End: last,
                    }[e.key]
                    if (next !== undefined) {
                      e.preventDefault()
                      focusOption(next)
                    }
                  }}
                  onClick={() => {
                    close()
                    if (key !== value) pick(key)
                  }}
                >
                  {icon && (
                    <span className="choiceSign" aria-hidden="true">
                      {icon}
                    </span>
                  )}
                  <span>
                    <b>
                      {label}
                      {tag && <em>{tag}</em>}
                    </b>
                    {note && <small>{note}</small>}
                  </span>
                  {key === value && <Check className="choiceCheck" size={22} aria-hidden="true" />}
                </button>
              ))}
            </div>
            {!visible.length && <p role="status">没有匹配的选项</p>}
          </div>
        </dialog>
      )}
    </>
  )
}
