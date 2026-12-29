import { Choice } from './Choice'
import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  CloudDownload,
  Download,
  FileJson2,
  FileText,
  Upload,
  ChevronRight,
  LibraryBig,
  Save,
} from 'lucide-react'
import type { Book, ShelfBook, Workspace, Preferences } from '@weiwan/shared'
import { request, post, put, msg, notify, go, useApp } from './api'
import { Cover } from './Cover'
import { Field, Modal, Button, Notice, Toggle, Loading, Woodcut } from './ui'
import { WritingFields } from './Fields'
async function download(path: string, filename: string) {
  const name = filename.replace(/[\\/:*?"<>|\r\n]/g, '_')
  // Android's system document picker owns the output stream. A WebView cannot download blob URLs.
  const files = (window as Window & { WeiwanFiles?: { save: (path: string, name: string) => void } })
    .WeiwanFiles
  if (files) {
    files.save(path, name)
    return
  }
  const result = await fetch(path)
  if (!result.ok) {
    const data = await result.json().catch(() => null)
    throw Error(data?.error || '导出未完成，请稍后再试')
  }
  const href = URL.createObjectURL(await result.blob())
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(href), 60000)
}
const items = [
  ['txt', '纯文本', '按卷章排列，适合导入阅读器', FileText],
  ['md', 'Markdown', '保留书名、卷名与章节层级', BookOpen],
  ['json', 'JSON 备份', '包含本书所有时间线、设定、版本和记忆', FileJson2],
] as const
export function ExportBook({
  book,
  close,
}: {
  book: Pick<Book, 'id' | 'title' | 'genre' | 'active_branch_id'>
  close: () => void
}) {
  const [w, load] = useState<Workspace>(),
    [branch, choose] = useState(book.active_branch_id),
    [error, warn] = useState('')
  const [saving, save] = useState(false)
  const path = '/books/' + book.id
  useEffect(() => {
    void request<Workspace>(path)
      .then(load)
      .catch((e) => warn(msg(e)))
  }, [path])
  return (
    <Modal title="导出作品" plate="post" close={close}>
      <div className="stack">
        <div className="transferBook">
          <Cover book={book} />
          <div>
            <h3>{book.title}</h3>
            {w && (
              <small>
                {w.book.chapter_count} 章 · {w.branches.length} 条时间线
              </small>
            )}
          </div>
        </div>
        {w && (
          <div className="field">
            <span>
              正文时间线<small>TXT / Markdown</small>
            </span>
            <Choice
              name="正文时间线"
              value={branch}
              pick={choose}
              plate="fork"
              items={w.branches.map((b) => ({ value: b.id, label: b.name }))}
            />
          </div>
        )}
        <Notice text={error} />
        <div className="transferList">
          {items.map(([format, label, hint, I]) => {
            const disabled = format === 'json' && w?.task
            const url =
              '/api' +
              path +
              '/export?format=' +
              format +
              (format === 'json' ? '' : '&branch=' + encodeURIComponent(branch))
            return (
              <button
                type="button"
                className="transferItem"
                key={format}
                disabled={!!disabled || saving || !w}
                onClick={() => {
                  save(true)
                  warn('')
                  void download(url, book.title + '.' + format)
                    .catch((e) => warn(msg(e)))
                    .finally(() => save(false))
                }}
              >
                <I />
                <div>
                  <b>{label}</b>
                  <small>{disabled ? '生成结束后可导出完整备份' : hint}</small>
                </div>
                <Download />
              </button>
            )
          })}
        </div>
        <p className="note">
          正文导出仅包含归档完成的章节。JSON 可能包含剧透、创作提示和文风参考，请妥善保管。
        </p>
      </div>
    </Modal>
  )
}
export function BookPreferences({
  book,
  close,
  saved,
}: {
  book: Book
  close: () => void
  saved: (w: Workspace) => void
}) {
  const [data, set] = useState(book),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  function edit(x: Partial<Preferences>) {
    set((b) => ({ ...b, ...x }))
  }
  async function save() {
    wait(true)
    try {
      const w = await put<Workspace>('/books/' + book.id, data)
      saved(w)
      close()
      notify('已保存本书设置')
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      large
      title="作品设置"
      plate="pen"
      close={close}
      footer={
        <>
          <Button onClick={close}>取消</Button>
          <Button className="primary" busy={busy} onClick={() => void save()}>
            <Save />
            保存设置
          </Button>
        </>
      }
    >
      <div className="stack bookSetup">
        <div className="transferBook">
          <Cover book={data} />
          <div>
            <h3>{data.title || '未命名'}</h3>
            <small>
              {data.branch_name} · {data.chapter_count} 章
            </small>
          </div>
        </div>
        <Field label="书名">
          <input value={data.title} onChange={(e) => set({ ...data, title: e.target.value })} />
        </Field>
        <Field label="简介">
          <textarea
            rows={4}
            value={data.synopsis}
            onChange={(e) => set({ ...data, synopsis: e.target.value })}
          />
        </Field>
        <div className="titleRow">
          <div>
            <b>静默预生成下一章</b>
            <p className="note">
              读至最新章末尾时提前请求正文，会消耗模型额度。执笔开启资料检索时也会查资料。未采用前不修改记忆。
            </p>
          </div>
          <Toggle
            label="静默预生成下一章"
            checked={data.auto_prefetch_enabled}
            onChange={(v) => set({ ...data, auto_prefetch_enabled: v })}
          />
        </div>
        <div className="titleRow">
          <div>
            <b>防剧透</b>
            <p className="note">默认遮住大纲和待写章节标题。</p>
          </div>
          <Toggle
            label="防剧透"
            checked={data.spoiler_shield_enabled}
            onChange={(v) => set({ ...data, spoiler_shield_enabled: v })}
          />
        </div>
        <WritingFields p={data} change={edit} />
        <Notice text={error} />
      </div>
    </Modal>
  )
}
type BackupFile = {
  format: string
  version: number
  works: Array<{ books: { title: string }[] }>
  preferences?: unknown
  models?: unknown[]
}
type ImportReport = { modelCount: number; imported: { id: string; title: string }[] }
export function DataPage() {
  const [file, choose] = useState<BackupFile>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(''),
    [settings, toggle] = useState(false),
    [report, finish] = useState<ImportReport>(),
    [books, set] = useState<ShelfBook[]>()
  const [exported, select] = useState<ShelfBook>()
  const [profiles, withProfiles] = useState(false),
    [exporting, save] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  function reload() {
    void request<ShelfBook[]>('/books?view=shelf')
      .then(set)
      .catch((e) => warn(msg(e)))
  }
  useEffect(() => {
    reload()
  }, [])
  async function parseFile(f?: File) {
    if (!f) return
    warn('')
    choose(undefined)
    finish(undefined)
    toggle(false)
    withProfiles(false)
    try {
      if (f.size > 128 * 1024 * 1024) throw Error('文件超过 128 MB，请分书备份后导入。')
      const data = JSON.parse(await f.text()) as BackupFile
      if (
        data.format !== 'weiwan' ||
        ![1, 2].includes(data.version) ||
        !Array.isArray(data.works) ||
        !data.works.every((w) => typeof w.books?.[0]?.title === 'string')
      )
        throw Error('请选择未完书局导出的 JSON 备份。')
      choose(data)
    } catch (e) {
      warn(e instanceof SyntaxError ? '文件不是有效的 JSON，请检查文件。' : msg(e))
    } finally {
      if (picker.current) picker.current.value = ''
    }
  }
  async function restore() {
    wait(true)
    warn('')
    try {
      const q = new URLSearchParams()
      if (settings) q.set('preferences', '1')
      if (profiles) q.set('profiles', '1')
      const query = q.toString()
      const d = await post<ImportReport>('/books/import' + (query ? '?' + query : ''), file)
      if (d.modelCount) await useApp.getState().refresh()
      finish(d)
      choose(undefined)
      reload()
    } catch (e) {
      warn(msg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="pageHead settingIntro">
        <div>
          <h2 className="inkTitle">数据管理</h2>
          <p>把书籍与记忆一起带走。</p>
        </div>
        <Woodcut name="archive" />
      </div>
      <div className="paper stack backupPage">
        <h3 className="ribbon">书架备份</h3>
        {books && (
          <div className="backupSummary">
            {[
              [books.length, '本作品'],
              [books.reduce((n, b) => n + b.chapter_count, 0), '章正文'],
              [books.reduce((n, b) => n + b.word_count, 0), '字'],
              [books.reduce((n, b) => n + b.clipping_count, 0), '条书摘'],
            ].map(([n, k]) => (
              <span key={k}>
                <b>{n.toLocaleString('zh-CN')}</b>
                {k}
              </span>
            ))}
          </div>
        )}
        <p className="note">以上统计来自各书当前时间线。备份含所有分支、书摘、设定、版本和进度，密钥除外。</p>
        <div className="row wrapRow backupButtons">
          <Button
            className="primary"
            busy={exporting}
            disabled={busy}
            onClick={() => {
              save(true)
              warn('')
              void download('/api/backup', 'weiwan-' + new Date().toISOString().slice(0, 10) + '.json')
                .catch((e) => warn(msg(e)))
                .finally(() => save(false))
            }}
          >
            <CloudDownload />
            备份整个书架
          </Button>
          <Button onClick={() => picker.current?.click()} disabled={busy}>
            <Upload />
            导入 JSON
          </Button>
          <input
            ref={picker}
            type="file"
            hidden
            accept="application/json,.json"
            aria-label="选择备份文件"
            onChange={(e) => void parseFile(e.target.files?.[0])}
          />
        </div>
        {!file && !report && (
          <details className="importDetails">
            <summary>换设备时如何恢复？</summary>
            <p>
              在旧设备备份整个书架，把 JSON
              文件复制到新设备后再导入。同名作品会另存为副本。自定义模板和禁用词可选恢复，手动添加的模型可选择导入地址和参数，之后需要重新填写密钥、绑定职责。环境模型不随备份迁移。
            </p>
          </details>
        )}
        {file && (
          <div className="stack importBox">
            <b>即将导入 {file.works.length} 本作品</b>
            <p className="note">将创建独立副本，同名书籍自动改名。原有书籍不会被覆盖。</p>
            {file.works.slice(0, 6).map((w, i) => (
              <span key={i}>
                《{w.books[0].title}》
                {books?.some((b) => b.title === w.books[0].title) ? ' · 同名，另存副本' : ''}
              </span>
            ))}
            {file.works.length > 6 && <small>另有 {file.works.length - 6} 本</small>}
            {!!file.preferences && (
              <label className="check">
                <input type="checkbox" checked={settings} onChange={(e) => toggle(e.target.checked)} />
                同时替换当前自定义模板与禁用词
              </label>
            )}
            {file.version === 2 && !!file.models?.length && (
              <label className="check">
                <input type="checkbox" checked={profiles} onChange={(e) => withProfiles(e.target.checked)} />
                添加 {file.models.length} 份模型配置，稍后自行检查地址、填写密钥并绑定
              </label>
            )}
            <div className="row">
              <Button className="primary" busy={busy} onClick={() => void restore()}>
                确认导入
              </Button>
              <Button disabled={busy} onClick={() => choose(undefined)}>
                取消
              </Button>
            </div>
          </div>
        )}
        <Notice text={error} />
        {report && (
          <div className="row wrapRow">
            <span className="success">
              已成功导入 {report.imported.length} 本作品
              {report.modelCount ? '，另有 ' + report.modelCount + ' 份待绑定的模型配置' : ''}
            </span>
            <Button className="quiet" onClick={() => go('')}>
              <LibraryBig />
              查看书架
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      <div className="titleRow">
        <h3 className="ribbon">按作品导出</h3>
      </div>
      {!books ? (
        <Loading />
      ) : !books.length ? (
        <p className="note">书架还没有作品。</p>
      ) : (
        <div className="paper transferList">
          {books.map((b) => (
            <button key={b.id} className="transferItem" onClick={() => select(b)}>
              <Cover book={b} />
              <div>
                <b>{b.title}</b>
                <small>
                  {b.branch_name} · {b.chapter_count} 章
                </small>
              </div>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      {exported && <ExportBook close={() => select(undefined)} book={exported} />}
    </>
  )
}
