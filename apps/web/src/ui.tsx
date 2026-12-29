import { useEffect, useRef, type ReactNode, type ButtonHTMLAttributes, type FormEvent } from 'react'
import { X, LoaderCircle, ArrowLeft, ChevronRight, Settings2, Plus, AlertCircle } from 'lucide-react'
import { go, useApp } from './api'

export function Button({
  children,
  className = '',
  busy = false,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button type="button" className={'btn ' + className} disabled={disabled || busy} {...props}>
      {busy && <LoaderCircle size={17} className="animate-spin" />}
      {children}
    </button>
  )
}
export function IconBtn({
  children,
  label,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={'icon ' + className} title={label} aria-label={label} {...props}>
      {children}
    </button>
  )
}
export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string
  hint?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={'field ' + className}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </label>
  )
}
const cuts = ['post', 'fork', 'archive', 'pen', 'books', 'lamp'] as const
type Cut = (typeof cuts)[number]
export function Woodcut({ name }: { name: Cut }) {
  return (
    <span
      aria-hidden="true"
      className="woodcut"
      style={{ backgroundPosition: cuts.indexOf(name) * 20 + '% center' }}
    />
  )
}
export function Modal({
  title,
  plate,
  children,
  close,
  large = false,
  drawer = false,
  footer,
}: {
  title: string
  plate?: Cut
  children: ReactNode
  close: () => void
  large?: boolean
  drawer?: boolean
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!,
      prev = document.body.style.overflow
    dialog.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = prev
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={(large ? 'wide ' : '') + (drawer ? 'drawer' : 'modal')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogInner">
        <div className="dialogHead">
          <h2>{title}</h2>
          {plate && <Woodcut name={plate} />}
          <IconBtn label="关闭" onClick={close}>
            <X />
          </IconBtn>
        </div>
        <div className="dialogBody">{children}</div>
        {footer && <div className="dialogFoot">{footer}</div>}
      </div>
    </dialog>
  )
}
export function Ask({
  title,
  children,
  close,
  accept,
  label = '确认删除',
  danger = true,
}: {
  title: string
  children: ReactNode
  close: () => void
  accept: () => void
  label?: string
  danger?: boolean
}) {
  return (
    <Modal
      title={title}
      close={close}
      footer={
        <>
          <Button onClick={close}>取消</Button>
          <Button className={danger ? 'danger' : 'primary'} onClick={accept}>
            {label}
          </Button>
        </>
      }
    >
      <p className="bodyText">{children}</p>
    </Modal>
  )
}
export function Notice({ text }: { text: string }) {
  return text ? (
    <div role="alert" className="notice">
      <AlertCircle size={17} />
      <span>{text}</span>
    </div>
  ) : null
}
export function Brand() {
  return (
    <a href="#/" className="brand">
      <span className="shopSign">
        <img src="/mark.svg" alt="" />
      </span>
      未完书局
    </a>
  )
}
export function Header({ back }: { back?: string }) {
  const route = useApp((s) => s.route)
  return (
    <header className={'global' + (back ? ' inside' : '')}>
      <div className="wrap flex items-center justify-between h-full">
        <div className="flex items-center gap-6">
          <Brand />
          {back && (
            <span className="crumb">
              <ChevronRight size={16} />
              {back}
            </span>
          )}
        </div>
        <nav aria-label="主导航" className="flex items-center gap-1">
          {!back && (
            <a className="nav createNav" href="#/new">
              <Plus />
              灵感开书
            </a>
          )}
          {!back || !route.startsWith('settings') ? (
            <a className="nav toSettings" href="#/settings" aria-label="设置">
              <Settings2 />
              <span>设置</span>
            </a>
          ) : null}
          {back && (
            <Button className="quiet" onClick={() => go('')}>
              <ArrowLeft />
              返回书架
            </Button>
          )}
        </nav>
      </div>
    </header>
  )
}
export function submit(fn: () => void) {
  return (e: FormEvent) => {
    e.preventDefault()
    fn()
  }
}
export function Loading({ text = '正在载入…' }: { text?: string }) {
  return (
    <div className="loading">
      <LoaderCircle className="animate-spin" size={21} />
      {text}
    </div>
  )
}
export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      className={'toggle ' + (checked ? 'on' : '')}
      onClick={() => onChange(!checked)}
    >
      <i />
    </button>
  )
}
