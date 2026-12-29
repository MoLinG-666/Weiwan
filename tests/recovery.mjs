// Starts its own real server using a disposable data directory and the environment
// writer. Exercises process restart and independently retryable archival.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
const sandbox = mkdtempSync(join(tmpdir(), 'weiwan-restart-'))
const port = Number(process.env.RECOVERY_PORT || 4394)
process.env.TEST_URL = 'http://127.0.0.1:' + port
const { api, server, dir } = await import('./driver.mjs')
const launch = (value = port) =>
  spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: { ...process.env, NOVEL_DATA_DIR: sandbox, PORT: String(value) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
let child
async function start() {
  const next = launch()
  next.stderr.on('data', (t) => process.stderr.write(t))
  const [message] = await once(next.stdout, 'data', { signal: AbortSignal.timeout(30000) })
  assert(message.toString().includes('127.0.0.1:' + port))
  assert((await api('/health')).ok)
  return next
}
async function stop(signal) {
  if (!child || child.exitCode !== null || child.signalCode) return
  const done = once(child, 'exit')
  child.kill(signal)
  await done
}
async function raw(path, body = {}) {
  return fetch(server + '/api' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
try {
  child = await start()
  const profiles = await api('/llm-profiles')
  assert(
    profiles.some((p) => p.environment),
    'Set NOVEL_MODEL before starting this test.',
  )
  const draft = JSON.parse(readFileSync(process.env.TEST_DRAFT || dir + '/draft.json', 'utf8'))
  const w = await api('/books/genesis/confirm', 'POST', {
    draft,
    preferences: { user_premise: draft.synopsis, genre: '悬疑', target_chapter_words: 960 },
  })
  const path = '/books/' + w.book.id,
    chapter = '/chapters/' + w.chapters[0].id
  const model = {
    name: '归档恢复验证',
    model_name: 'unconnected',
    base_url: 'http://127.0.0.1:1/v1',
    roles: ['archivist'],
    api_key: randomUUID(),
    temperature: 0.4,
    top_p: 1,
    max_tokens: 512,
    context_limit: 32768,
    json_mode: true,
  }
  const profile = await api('/llm-profiles', 'POST', model)
  assert(!JSON.stringify(profile).includes(model.api_key))
  const conn = new Database(join(sandbox, 'weiwan.sqlite'), { readonly: true })
  try {
    const value = conn.prepare('SELECT api_key FROM llm_profiles WHERE id=?').pluck().get(profile.id)
    assert(value && value !== model.api_key)
  } finally {
    conn.close()
  }
  const full = await api('/backup')
  assert(!JSON.stringify(full).includes(model.api_key))
  assert.equal(full.models.length, 1)
  const imported = await api('/books/import?profiles=1', 'POST', full)
  const disconnected = (await api('/llm-profiles')).find((m) => m.name.startsWith('导入'))
  assert(disconnected && !disconnected.has_key && disconnected.defaults.length === 0)
  await api('/llm-profiles/' + disconnected.id, 'DELETE')
  await api('/books/' + imported.imported[0].id, 'DELETE')
  console.log('PASS 本地配置加密、备份不含密钥、导入模型无自动绑定')
  const response = await raw(path + '/chapters/next/stream')
  assert(response.ok)
  const second = launch(port + 1)
  let rejected = ''
  second.stderr.on('data', (s) => {
    rejected += s
  })
  try {
    const [result] = await once(second, 'exit', { signal: AbortSignal.timeout(16000) })
    assert(result !== 0 && rejected.includes('此数据目录已有'))
  } finally {
    if (second.exitCode === null) second.kill()
  }
  const w2 = await api(path)
  assert(w2.task)
  const lockedBackup = await fetch(server + '/api/backup')
  assert.equal(lockedBackup.status, 409)
  assert.equal(lockedBackup.headers.has('content-disposition'), false)
  console.log('PASS 第二个进程不会抢占任务，写作期间拒绝下载不完整备份')
  for (let retry = 0; retry < 1200; retry++) {
    const state = await api(chapter)
    if (state.content.length > 30) break
    await wait(120)
  }
  await stop('SIGKILL')
  await response.body.cancel().catch(() => {})
  child = await start()
  const paused = await api(chapter)
  assert(['paused', 'archive_failed'].includes(paused.status), paused.status)
  assert(paused.content.length > 30 && !(await api(path)).task)
  console.log('PASS 进程中断后保留', paused.word_count, '字', paused.status)
  const res = await raw(chapter + '/resume/stream')
  const body = await res.text()
  assert(body.includes('failure'))
  const pending = await api(chapter)
  assert.equal(pending.status, 'archive_failed')
  assert(pending.content.startsWith(paused.content))
  assert.equal((await api(path)).head_index, 0)
  assert.equal((await api(path + '/memory-logs')).length, 0)
  console.log('PASS 归档接口不可用时保留正文，设定变更未提交')
  await api('/llm-profiles/' + profile.id, 'DELETE')
  process.env.LIBRARY_ONLY = '1'
  process.env.BOOK_ID = w.book.id
  const { stream } = await import('./serial.mjs')
  const { c, stages, texts } = await stream(chapter + '/resume/stream', {})
  assert.equal(c.content, pending.content)
  assert.equal(texts, 0)
  assert(!stages.includes('正在执笔创作'))
  assert.equal((await api(path)).head_index, 1)
  console.log('PASS 已恢复真实归档，未重复执笔')
} finally {
  await stop('SIGTERM')
  rmSync(sandbox, { force: true, recursive: true })
}
