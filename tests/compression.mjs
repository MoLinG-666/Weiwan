// Live digest test. It expands an exported test book into an isolated 21-chapter fixture.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const sandbox = mkdtempSync(join(tmpdir(), 'weiwan-digest-'))
process.env.NOVEL_DATA_DIR = sandbox
const { db, update, atomic } = await import('../apps/server/dist/db.js')
const { maintain } = await import('../apps/server/dist/rolling.js')
const { importBackup } = await import('../apps/server/dist/backup.js')
const { activeLine, headIndex, row, volumes, createChapter, lineById, bookInfo, digests, chapterRefs } =
  await import('../apps/server/dist/repository.js')
const { getModel } = await import('../apps/server/dist/profiles.js')
const { writerContext } = await import('../apps/server/dist/context.js')
const { Generation } = await import('@weiwan/shared')
const data = JSON.parse(
  readFileSync((process.env.TEST_OUTPUT || 'test-results') + '/book-backup.json', 'utf8'),
)
try {
  const { imported } = importBackup(data)
  const id = imported[0].id
  const original = activeLine(id)
  assert.equal(headIndex(original), 3)
  const v = volumes(original.id)[0],
    sheet = JSON.parse(row(original.head_chapter_id).beat_sheet_json)
  atomic(() => {
    db.prepare("DELETE FROM chapters WHERE branch_id=? AND status='planned'").run(original.id)
    update('volumes', { end_chapter: 30 }, 'id=?', v.id)
    let parent = original.head_chapter_id
    for (let n = 4; n <= 22; n++) {
      const idx = createChapter(original, n, v.id, sheet)
      if (n === 22) break
      const action = n % 2 === 0 ? '核对邮局交接簿' : '查明铜币流转记录'
      update(
        'chapters',
        {
          parent_chapter_id: parent,
          status: 'completed',
          title: '核对记录 ' + n,
          summary: '第 ' + n + ' 次退潮，许汀在旧栈桥' + action + '，在第 ' + n + ' 页记下退潮时间。',
          content: '退潮后，许汀在第' + n + '页做了标记。',
        },
        'id=?',
        idx,
      )
      parent = idx
    }
    update('branches', { head_chapter_id: parent }, 'id=?', original.id)
  })
  const line = lineById(original.id)
  await maintain(
    line.id,
    line.head_chapter_id,
    Generation.parse({}),
    new AbortController().signal,
    console.log,
  )
  const entries = digests(line.id)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].end_chapter, 9)
  assert(entries[0].summary.length > 60)
  const next = chapterRefs(line).at(-1)
  const snap = writerContext(
    getModel('writer'),
    bookInfo(id),
    line,
    row(next.id),
    sheet,
    Generation.parse({}),
  )
  const history = snap.layers.find((x) => x.name === '近期摘要').content
  assert(history.includes('第10章') && !history.includes('第9章'))
  assert(snap.messages[1].content.includes(entries[0].summary))
  console.log('PASS 第 21 章触发真实模型压缩，前 9 章大事记 + 最近 12 章', entries[0].summary.length, '字')
} finally {
  db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
