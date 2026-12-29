import { useState, useRef, useEffect, useMemo } from 'react'
import { diffChars } from 'diff'
import { Undo2, PenLine, Feather } from 'lucide-react'
import { countWords, chapterName, type Selected } from '@weiwan/shared'
import { post, msg, notify, fmt } from './api'
import { Ask, Button, Modal, Notice, Toggle } from './ui'
import type { ReaderState } from './reading'
import './manuscript.css'

function Changes({ before, after }: { before: string; after: string }) {
  const parts = useMemo(
    () => diffChars(before, after, { maxEditLength: 1600, timeout: 120 }),
    [before, after],
  )
  return (
    <div className="quote diff" aria-label="修改对照">
      {parts?.map((p, i) =>
        p.removed ? <del key={i}>{p.value}</del> : p.added ? <ins key={i}>{p.value}</ins> : p.value,
      ) ?? (
        <>
          <del>{before}</del>
          {'\n'}
          <ins>{after}</ins>
        </>
      )}
    </div>
  )
}

export function Manuscript({ r, pick, close }: { r: ReaderState; pick?: Selected; close: () => void }) {
  const c = r.chapter!
  const [source] = useState(
    () =>
      pick ?? {
        excerpt: c.content,
        start: 0,
        end: c.content.length,
        revision: c.revision,
        branch_id: r.work!.book.active_branch_id,
      },
  )
  const original = source.excerpt
  const [title, rename] = useState(c.title)
  const [text, write] = useState(original)
  const [instruction, direct] = useState('')
  const [applied, record] = useState('')
  const [undo, remember] = useState<{ text: string; applied: string }[]>([])
  const [assist, ask] = useState(!!pick)
  const [compare, show] = useState(false)
  const [archive, plan] = useState(false)
  const [error, warn] = useState('')
  const [busy, wait] = useState<'model' | 'save' | ''>('')
  const [confirm, guard] = useState(false)
  const controller = useRef<AbortController>()
  const area = useRef<HTMLDivElement>(null)
  const prompt = useRef<HTMLDivElement>(null)
  const dirty = text !== original || title.trim() !== c.title
  const root = '/chapters/' + c.id
  const target = { ...source, whole: !pick }
  const canSave =
    dirty &&
    title.trim() &&
    (!pick ? text.trim() : text.trim() || source.end - source.start < c.content.length)
  useEffect(() => () => controller.current?.abort(), [])
  function toggleRequest() {
    ask(!assist)
    if (!assist) requestAnimationFrame(() => prompt.current?.scrollIntoView({ block: 'nearest' }))
  }
  function dismiss() {
    if (busy === 'save') return
    if (dirty || busy) guard(true)
    else close()
  }
  function resetScroll() {
    area.current?.closest('.dialogBody')?.scrollTo(0, 0)
  }
  async function preview() {
    if (busy || !instruction.trim() || !text.trim()) return
    if (r.missing.includes('writer')) {
      warn('请在模型连接里绑定执笔模型。也可以直接手动修改并保存。')
      return
    }
    wait('model')
    warn('')
    const ctrl = (controller.current = new AbortController())
    try {
      const result = await post<{ replacement: string }>(
        root + '/excerpt-rewrite',
        { ...target, draft: text, instruction },
        ctrl.signal,
      )
      if (ctrl.signal.aborted) return
      if (result.replacement === text) {
        warn('模型返回的文字没有变化，试试更具体的意见。')
        return
      }
      remember((old) => [...old, { text, applied }])
      record(instruction.trim())
      write(result.replacement)
      direct('')
      show(true)
      ask(false)
      resetScroll()
    } catch (e) {
      if (!ctrl.signal.aborted) warn(msg(e))
    } finally {
      wait('')
    }
  }
  async function save() {
    if (busy || !canSave) return
    wait('save')
    warn('')
    try {
      const { chapter_id } = await post<{ chapter_id: string }>(root + '/editions', {
        ...target,
        replacement: text,
        title,
        instruction: applied,
      })
      close()
      try {
        await r.refresh(chapter_id, 0)
      } catch {
        notify('新版已保存，请重新打开本书查看')
        return
      }
      if (archive) {
        await r.stream('/chapters/' + chapter_id + '/resume/stream', {}, false, true)
      } else {
        notify('已保存新版，原稿可在「版本快照」中找回')
      }
    } catch (e) {
      warn(msg(e))
    } finally {
      wait('')
    }
  }
  return (
    <Modal
      title={pick ? '局部改写' : '修改本章'}
      plate="pen"
      close={dismiss}
      large
      footer={
        <div className="editionFoot">
          <Button className="quiet" onClick={dismiss} disabled={busy === 'save'}>
            取消
          </Button>
          <Button
            className="primary"
            disabled={!canSave || !!busy}
            busy={busy === 'save'}
            onClick={() => void save()}
          >
            {archive ? '保存并归档' : '保存新版'}
          </Button>
        </div>
      }
    >
      <div className="edition" ref={area}>
        <div className="editionInfo">
          <span>
            第 {c.chapter_index} 章 · v{c.revision}
          </span>
          <span>{fmt(countWords(text))} 字</span>
        </div>
        {!pick ? (
          <input
            className="editionTitle"
            aria-label="章名"
            value={title}
            onChange={(e) => rename(e.target.value)}
            disabled={!!busy}
            placeholder="章名"
          />
        ) : (
          <h3>{chapterName(c.title)}</h3>
        )}
        <div className="editionTabs">
          <button aria-pressed={!compare} onClick={() => show(false)}>
            <PenLine size={17} />
            手动修改
          </button>
          <button aria-pressed={compare} onClick={() => show(true)}>
            对照原文
          </button>
        </div>
        {compare ? (
          <>
            {!pick && title !== c.title && <Changes before={c.title} after={title} />}
            <Changes before={original} after={text} />
          </>
        ) : (
          <textarea
            className={'editionBody' + (pick ? ' excerpt' : '')}
            aria-label={pick ? '选段正文' : '本章正文'}
            value={text}
            disabled={!!busy}
            onChange={(e) => write(e.target.value)}
            spellCheck={false}
          />
        )}
        <div className="editionOptions">
          <button disabled={!!busy} aria-expanded={assist} onClick={toggleRequest}>
            <Feather size={18} />
            {assist ? '收起修改意见' : '让模型修改'}
          </button>
          {!!undo.length && (
            <button
              disabled={!!busy}
              onClick={() => {
                const prior = undo.at(-1)!
                write(prior.text)
                record(prior.applied)
                remember(undo.slice(0, -1))
                show(false)
                warn('')
              }}
            >
              <Undo2 size={17} />
              撤回模型修改
            </button>
          )}
        </div>
        {assist && (
          <div ref={prompt} className="editionRequest">
            <textarea
              aria-label="修改意见"
              rows={3}
              maxLength={8000}
              value={instruction}
              disabled={!!busy}
              onChange={(e) => direct(e.target.value)}
              placeholder={pick ? '希望这段文字如何改变？' : '比如，保留开头和结尾，把中间的争执写得更克制。'}
            />
            <div className="row wrapRow">
              {['精简重复内容', '加强紧张感', '增加潜台词对话'].map((v) => (
                <button
                  className="chip"
                  disabled={!!busy}
                  key={v}
                  onClick={() => direct(instruction ? instruction + '；' + v : v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="editionSend">
              <span className="note">发送当前{pick ? '选段及上下文' : '章稿'}和相关设定，可能计费。</span>
              {busy === 'model' ? (
                <Button onClick={() => controller.current?.abort()}>停止修改</Button>
              ) : (
                <Button
                  disabled={!!busy || !instruction.trim() || !text.trim()}
                  onClick={() => void preview()}
                >
                  预览改写
                </Button>
              )}
            </div>
          </div>
        )}
        <Notice text={error} />
        {archive || !r.missing.includes('archivist') ? (
          <div className="titleRow">
            同时归档记忆
            <Toggle label="同时归档记忆" checked={archive} onChange={plan} />
          </div>
        ) : null}
        <p className="note">
          原稿留在版本快照，后续章节留在原时间线。
          {archive ? '归档会调用模型，可能计费。' : '仅在本机保存，归档后可接着写。'}
        </p>
      </div>
      {confirm && (
        <Ask title="放弃本次修改？" label="放弃修改" close={() => guard(false)} accept={close}>
          未保存的修改会丢失，之前保存的版本不受影响。
        </Ask>
      )}
    </Modal>
  )
}
