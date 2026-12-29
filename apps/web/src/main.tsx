import './style.css'
import { Component, lazy, Suspense, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { X } from 'lucide-react'
import { Library } from './Library'
import { useApp, report } from './api'
import { Button, IconBtn, Loading } from './ui'

const Settings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })))
const NewBook = lazy(() => import('./Genesis').then((m) => ({ default: m.NewBook })))
const Reader = lazy(() => import('./Reader').then((m) => ({ default: m.Reader })))

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="narrow stack mt-12" role="alert">
        <h1>书页未能打开</h1>
        <p>请重新载入，或回到书架后再试一次。</p>
        <div className="row">
          <Button className="primary" onClick={() => location.reload()}>
            重新载入
          </Button>
          <a className="btn" href="#/">
            返回书架
          </a>
        </div>
      </main>
    )
  }
}
function Notifications() {
  const message = useApp((s) => s.message)
  return message ? (
    <div className="toast" role="status">
      {message}
      <IconBtn label="关闭提示" onClick={() => useApp.getState().notify('')}>
        <X />
      </IconBtn>
    </div>
  ) : null
}
function App() {
  const route = useApp((s) => s.route)
  const [path, id, mode] = route.split('/')
  useEffect(() => {
    void useApp.getState().refresh().catch(report)
  }, [])
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    if (path) document.getElementById('arrival')?.remove()
  }, [route])
  return (
    <>
      <PageBoundary key={path}>
        <Suspense fallback={<Loading text="正在打开书页…" />}>
          {path === 'settings' ? (
            <Settings tab={id || 'models'} />
          ) : path === 'new' ? (
            <NewBook />
          ) : path === 'book' ? (
            <Reader
              key={id}
              bookId={id}
              immediate={mode === 'start'}
              initialPanel={mode === 'clippings' || mode === 'catalog' || mode === 'lines' ? mode : undefined}
            />
          ) : (
            <Library />
          )}
        </Suspense>
      </PageBoundary>
      <Notifications />
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
