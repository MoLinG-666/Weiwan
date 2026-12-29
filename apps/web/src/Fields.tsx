import { useState, type Ref } from 'react'
import { Check, Minus, Plus, Trash2 } from 'lucide-react'
import { voiceParts, voiceValue, voices, splitTags, type Beat, type Preferences } from '@weiwan/shared'
import { Field, IconBtn, Button, Toggle } from './ui'
export function Tags({
  label,
  values,
  change,
  hint = '用顿号或逗号分隔',
  suggestions,
}: {
  label: string
  values: string[]
  change: (s: string[]) => void
  hint?: string
  suggestions?: string[]
}) {
  const [value, set] = useState(values.join('、'))
  function update(next: string) {
    set(next)
    change(splitTags(next))
  }
  return (
    <div className="tagInput">
      <Field label={label} hint={hint}>
        <input
          value={value}
          placeholder={suggestions ? '可点选，也可以自己写' : undefined}
          onChange={(e) => update(e.target.value)}
        />
      </Field>
      {suggestions && (
        <div className="toneChoices" role="group" aria-label="常用基调">
          {suggestions.map((tag) => {
            const active = values.includes(tag)
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  update((active ? values.filter((x) => x !== tag) : [...values, tag]).join('、'))
                }
              >
                {active && <Check size={15} />}
                {tag}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
export function BeatFields({ beat: b, change }: { beat: Beat; change: (v: Beat) => void }) {
  return (
    <div className="stack">
      {(
        [
          ['chapter_title', '章名'],
          ['scene_opening', '场景起点'],
          ['core_conflict', '核心冲突'],
          ['pacing_and_tone', '节奏与氛围'],
        ] as const
      ).map(([k, label]) => (
        <Field key={k} label={label}>
          <input value={b[k]} onChange={(e) => change({ ...b, [k]: e.target.value })} />
        </Field>
      ))}
      <Tags
        label="出场角色"
        values={b.featured_characters}
        change={(a) => change({ ...b, featured_characters: a })}
      />
      <Field label="场景节拍" hint="每行一条，共 3 至 5 条">
        <textarea
          rows={6}
          value={b.beats.join('\n')}
          onChange={(e) => change({ ...b, beats: e.target.value.split('\n') })}
        />
      </Field>
      <Tags
        label="埋下伏笔"
        values={b.foreshadowing_to_plant}
        change={(a) => change({ ...b, foreshadowing_to_plant: a })}
      />
      <Tags
        label="回收伏笔"
        values={b.foreshadowing_to_payoff}
        change={(a) => change({ ...b, foreshadowing_to_payoff: a })}
      />
    </div>
  )
}
export function WritingFields({
  p,
  change,
  genreRef,
}: {
  p: Preferences
  change: (v: Partial<Preferences>) => void
  genreRef?: Ref<HTMLInputElement>
}) {
  const words = p.target_chapter_words
  const voice = voiceParts(p.pov_mode)
  const [lastRule, setRule] = useState(voice.custom)
  function pickVoice(mode: string, ensemble = voice.ensemble, custom = voice.custom) {
    change({ pov_mode: voiceValue(mode, ensemble, custom) })
  }
  const step = (amount: number) =>
    change({ target_chapter_words: Math.min(20000, Math.max(300, (words || 0) + amount)) })
  return (
    <div className="stack writingFields">
      <div className="storyBasics">
        <div className="field narrator">
          <span>
            谁来讲故事<small>可随场景切换</small>
          </span>
          <div role="group" aria-label="叙事方式" className="povChoices">
            {voices.map(([view, label, example]) => (
              <button
                key={view}
                type="button"
                aria-pressed={voice.mode === view}
                aria-label={label}
                onClick={() => pickVoice(view, voice.ensemble, lastRule)}
              >
                <b>{label}</b>
                <small>{example}</small>
                {voice.mode === view && <Check size={18} />}
              </button>
            ))}
          </div>
          {voice.mode === '自定义' && (
            <textarea
              aria-label="叙事规则"
              rows={3}
              maxLength={480}
              value={voice.custom}
              placeholder="例如，日记由我来写，回忆用第三人称，信里用“你”。"
              onChange={(e) => {
                setRule(e.target.value)
                pickVoice('自定义', voice.ensemble, e.target.value)
              }}
            />
          )}
          <div className="castToggle">
            <div>
              <b>群像叙事</b>
              <p>让几位主角轮流讲自己的故事。</p>
            </div>
            <Toggle label="群像叙事" checked={voice.ensemble} onChange={(v) => pickVoice(voice.mode, v)} />
          </div>
        </div>
        <div className="field">
          <span>
            单章目标字数<small>含标点，不计空白</small>
          </span>
          <div className="wordsControl">
            <div className="countStepper">
              <button
                aria-label="减少 500 字"
                type="button"
                disabled={words <= 300}
                onClick={() => step(-500)}
              >
                <Minus />
              </button>
              <input
                aria-label="单章目标字数"
                inputMode="numeric"
                type="number"
                min={300}
                max={20000}
                step={1}
                required
                value={words || ''}
                onChange={(e) => change({ target_chapter_words: +e.target.value })}
              />
              <button
                aria-label="增加 500 字"
                type="button"
                disabled={words >= 20000}
                onClick={() => step(500)}
              >
                <Plus />
              </button>
            </div>
            <div className="wordSizes">
              {[1500, 3000, 5000].map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={size === words}
                  onClick={() => change({ target_chapter_words: size })}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
          <p className="note">
            {words >= 3000
              ? '约每 2,000 至 2,500 字提醒模型一次，分段续写可能增加用量。'
              : '按目标篇幅创作，允许自然收尾。'}
          </p>
        </div>
      </div>
      <Field label="题材">
        <input
          ref={genreRef}
          maxLength={100}
          placeholder="例如东方奇幻"
          value={p.genre}
          onChange={(e) => change({ genre: e.target.value })}
        />
      </Field>
      <Tags
        label="情感基调"
        hint="可多选"
        suggestions={['温暖', '幽默', '紧张', '冷峻', '浪漫']}
        values={p.tone_tags}
        change={(v) => change({ tone_tags: v })}
      />
      <Field label="文风要求">
        <textarea
          rows={2}
          placeholder="用短句，克制地写，给对话留一些余地…"
          value={p.style_guide}
          onChange={(e) => change({ style_guide: e.target.value })}
        />
      </Field>
      <Tags label="本书禁用套话" values={p.banned_phrases} change={(v) => change({ banned_phrases: v })} />
      {p.style_samples.map((sample, i) => (
        <div className="flex items-center gap-2" key={i}>
          <Field className="flex-1" label={'文风参考 ' + (i + 1)}>
            <textarea
              rows={4}
              value={sample}
              placeholder="粘贴你有权使用的范文片段"
              onChange={(e) =>
                change({ style_samples: p.style_samples.map((s, n) => (n === i ? e.target.value : s)) })
              }
            />
          </Field>
          <IconBtn
            label="移除范文"
            onClick={() => change({ style_samples: p.style_samples.filter((_, n) => n !== i) })}
          >
            <Trash2 />
          </IconBtn>
        </div>
      ))}
      {p.style_samples.length < 3 && (
        <Button
          className="quiet self-start"
          onClick={() => change({ style_samples: [...p.style_samples, ''] })}
        >
          <Plus />
          添加文风参考 ({p.style_samples.length}/3)
        </Button>
      )}
    </div>
  )
}
