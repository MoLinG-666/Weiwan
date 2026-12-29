import Database from 'better-sqlite3'
import { mkdirSync, chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import { dataDir, now, HttpError } from './config.js'
import { migrations } from './schema.js'
import { defaults } from './templates.js'

mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const path = resolve(dataDir, 'weiwan.sqlite')
export const db: Database.Database = new Database(path)
chmodSync(path, 0o600)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')
type Params = unknown[]
// Share the bounded set of frequently used statements. SQL is internal and values
// are bound on every call. A statement in this cache never uses pluck() or iterate().
const prepared = new Map<string, Database.Statement>()
function statement(sql: string) {
  const found = prepared.get(sql)
  if (found) return found
  const query = db.prepare(sql)
  if (prepared.size >= 128) prepared.delete(prepared.keys().next().value!)
  prepared.set(sql, query)
  return query
}
// All table and column names are internal constants. Values always go through bindings.
export function run(sql: string, ...params: Params) {
  return statement(sql).run(...params)
}
export function one<T>(sql: string, ...params: Params) {
  return statement(sql).get(...params) as T | undefined
}
export function must<T>(sql: string, ...params: Params): T {
  const x = one<T>(sql, ...params)
  if (!x) throw new HttpError(404, '记录不存在或已删除')
  return x
}
export function many<T>(sql: string, ...params: Params) {
  return statement(sql).all(...params) as T[]
}
export function insert(table: string, record: Record<string, unknown>) {
  const fields = Object.keys(record)
  return run(
    'INSERT INTO ' + table + ' (' + fields.join(',') + ') VALUES (' + fields.map(() => '?').join(',') + ')',
    ...Object.values(record),
  )
}
export function update(table: string, changes: Record<string, unknown>, where: string, ...params: Params) {
  return run(
    'UPDATE ' +
      table +
      ' SET ' +
      Object.keys(changes)
        .map((k) => k + '=?')
        .join(',') +
      ' WHERE ' +
      where,
    ...Object.values(changes),
    ...params,
  )
}
export function atomic<T>(fn: () => T): T {
  return db.transaction(fn).immediate()
}
export function template(key: string) {
  return must<{ content: string }>('SELECT content FROM prompt_templates WHERE template_key=?', key).content
}
export function setting(key: string, def = '') {
  return one<{ value: string }>('SELECT value FROM settings WHERE key=?', key)?.value ?? def
}
export function setSetting(key: string, value: string) {
  run('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)', key, value)
}
atomic(() => {
  const version = Number(db.pragma('user_version', { simple: true }))
  if (version > migrations.length) throw Error('数据库版本高于程序版本，请先更新程序')
  for (let i = version; i < migrations.length; i++) {
    db.exec(migrations[i])
    db.pragma('user_version = ' + (i + 1))
  }
  for (const [key, t] of Object.entries(defaults)) {
    run(
      'INSERT INTO prompt_templates(template_key,name,content,updated_at) VALUES (?,?,?,?) ON CONFLICT(template_key) DO UPDATE SET content=excluded.content,name=excluded.name WHERE prompt_templates.is_custom=0 AND prompt_templates.content<>excluded.content',
      key,
      t.name,
      t.content,
      now(),
    )
  }
})

// Claim the store only for the HTTP server. An import, test or second server
// must never interrupt a live author's generation by merely opening the file.
export function claimStore(singleProcessHost = false) {
  const owner = String(process.pid)
  atomic(() => {
    const previous = Number(setting('server_pid'))
    // Android guarantees one application process per private store. After a force-stop
    // its old PID may already belong to an unrelated app, which we cannot inspect.
    if (!singleProcessHost && previous && previous !== process.pid) {
      let alive = true
      try {
        process.kill(previous, 0)
      } catch (e) {
        alive = (e as NodeJS.ErrnoException).code !== 'ESRCH'
      }
      if (alive) throw new Error('此数据目录已有未完书局在运行，请使用现有窗口或设置其他 NOVEL_DATA_DIR。')
    }
    setSetting('server_pid', owner)
    run("UPDATE tasks SET status='interrupted',error='服务曾重启',updated_at=? WHERE status='running'", now())
    run(
      "UPDATE chapters SET status=CASE WHEN status='archiving' THEN 'archive_failed' ELSE 'paused' END,error='服务曾重启，已保留内容，请继续' WHERE status IN ('generating','archiving')",
    )
  })

  return () => {
    if (db.open) run("DELETE FROM settings WHERE key='server_pid' AND value=?", owner)
  }
}
