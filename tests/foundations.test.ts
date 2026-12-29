import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Lore } from '@weiwan/shared'

import { render } from '../apps/server/src/templates.js'

const sandbox = mkdtempSync(join(tmpdir(), 'weiwan-base-'))
process.env.NOVEL_DATA_DIR = sandbox
const { decodeJson, endpoint, estimate } = await import('../apps/server/src/llm.js')
const { trigger, budgetMessages, tail } = await import('../apps/server/src/context.js')
const { db } = await import('../apps/server/src/db.js')
test.after(() => {
  db.close()
  rmSync(sandbox, { recursive: true, force: true })
})
test('new SQLite store uses WAL, constraints, baseline migration and templates', () => {
  assert.equal(db.name, join(sandbox, 'weiwan.sqlite'))
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal')
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
  assert.equal(db.pragma('foreign_key_check').length, 0)
  assert.ok(db.pragma('user_version', { simple: true }))
  assert.equal(db.prepare('SELECT * FROM prompt_templates').all().length, 9)
})
test('compatible completions endpoint URLs preserve local and custom prefixes', () => {
  assert.equal(endpoint('https://example.org/').pathname, '/v1/chat/completions')
  assert.equal(endpoint('http://localhost:1234/v1/').pathname, '/v1/chat/completions')
  assert.equal(
    endpoint('http://localhost:1234/compatible/v1/chat/completions/').pathname,
    '/compatible/v1/chat/completions',
  )
})
test('JSON repair and untrusted double braces in input remain literal', () => {
  assert.deepEqual(decodeJson('```json\n{"title":"书名",}\n```'), { title: '书名' })
  assert.deepEqual(decodeJson('这是结果 {"ok":true} 结束'), { ok: true })
  assert.equal(render('{{passage}} {{style}}', { passage: '{{style}}$&', style: '朴实' }), '{{style}}$& 朴实')
  assert.equal(tail('文😀尾', 2), '😀尾')
})
test('aliases, keywords, cast, persistent world rules, and archived filtering', () => {
  const make = (name: string, overrides: Partial<Lore> = {}) =>
    ({ name, category: 'character', status: 'active', aliases: [], keywords: [], ...overrides }) as Lore
  const entries = [
    make('许汀', { aliases: ['阿汀'] }),
    make('童年旧信', { category: 'item', keywords: ['月牙'] }),
    make('废案', { status: 'archived', always_include: true }),
    make('时限', { category: 'rule', always_include: true }),
    make('陌生人'),
  ]
  const found = trigger(entries, '她看了看月牙。', ['阿汀'])
  assert.deepEqual(
    found.map((f) => f.entry.name),
    ['许汀', '时限', '童年旧信'],
  )
})
test('lower priority content is discarded first, P0 is never silently shortened', () => {
  const part = (s: string, priority: number) => ({
    key: s,
    name: s,
    priority,
    original_tokens: estimate(s),
    content: s,
  })
  const parts = [part('全文不可裁剪', 0), part('上文'.repeat(80), 1), part('参考'.repeat(300), 3)]
  const model = {
    id: 'a',
    model_name: 'a',
    base_url: 'http://localhost',
    temperature: 1,
    top_p: 1,
    max_tokens: 1800,
    context_limit: 2200,
    name: 'x',
    roles: [],
    json_mode: true,
  }
  const compose = () => [{ role: 'user' as const, content: parts.map((p) => p.content).join('\n') }]
  const snap = budgetMessages(parts, model, compose)
  assert(snap.input_estimate <= snap.budget)
  assert.equal(parts[1].content.length, 160)
  assert(parts[2].content.length < 600)
  assert.throws(() => budgetMessages(parts, { ...model, context_limit: 1896 }, compose), /必需/)
})
