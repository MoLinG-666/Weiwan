import { useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { imageSizes, painterRatios, ratioLabel, resolveFrame, type StudioConfig } from '@weiwan/shared'
import { Choice } from './Choice'

function shape(pair: string) {
  const [w, h] = pair.split(/[:x]/).map(Number)
  if (!w || !h) return null
  return (
    <i
      aria-hidden="true"
      className="frameShape"
      style={{ width: (24 * w) / Math.max(w, h), height: (24 * h) / Math.max(w, h) }}
    />
  )
}

export function ImageFrame({
  config,
  value,
  change,
  disabled,
  label,
}: {
  config: StudioConfig
  value: string
  change: (value: string) => void
  disabled?: boolean
  label: string
}) {
  const p = config.painter
  const model = config.images[p]
  const options = [
    ...(p === 'compatible'
      ? imageSizes.map((v) => ({
          value: v,
          label: v === 'default' ? '服务默认尺寸' : v.replace('x', ' × '),
          icon: shape(v),
        }))
      : []),
    ...painterRatios(p, model).map((v) => ({
      value: v,
      label: v + (v === '7:10' ? ' · 书架' : ''),
      icon: shape(v),
    })),
  ]
  const [manual, setManual] = useState(false)
  const custom = manual || !options.some((o) => o.value === value)
  const pixel = value.includes('x')
  const mode = custom ? (pixel ? 'pixels' : 'ratio') : value
  const frame = resolveFrame(p, model, value)
  const [w, h] = value.split(/[:x]/)
  const sep = pixel ? 'x' : ':'
  const size =
    frame.error === undefined && frame.width && frame.height ? frame.width + ' × ' + frame.height + ' px' : ''
  function select(next: string) {
    const edit = next === 'pixels' || next === 'ratio'
    setManual(edit)
    if (!edit) return change(next)
    if (next === 'pixels') {
      if (frame.error === undefined && frame.width) change(frame.width + 'x' + frame.height)
      else change(p === 'minimax' || p === 'international' ? '832x1248' : '1024x1536')
    } else change(pixel && +w && +h ? ratioLabel(+w, +h) : !pixel && value !== 'default' ? value : '2:3')
  }
  return (
    <div className="frameField stack smallGap">
      <div className="titleRow">
        <b>{label}</b>
        <span aria-live="polite">{size && (pixel ? ratioLabel(+w, +h) : size)}</span>
      </div>
      <Choice
        name="图片比例"
        value={mode}
        pick={select}
        disabled={disabled}
        leading={shape(value)}
        items={[
          ...(p === 'gemini'
            ? []
            : [
                { value: 'ratio', label: '自定义比例' },
                { value: 'pixels', label: '自定义像素' },
              ]),
          ...options,
        ]}
      />
      {custom && (
        <div className="framePair">
          <label>
            宽
            <input
              aria-label="图片宽"
              disabled={disabled}
              inputMode="numeric"
              maxLength={4}
              value={w}
              onChange={(e) => change(e.target.value + sep + h)}
            />
          </label>
          <button
            type="button"
            title="交换宽高"
            aria-label="交换宽高"
            disabled={disabled}
            onClick={() => change(h + sep + w)}
          >
            <ArrowLeftRight size={20} />
          </button>
          <label>
            高
            <input
              aria-label="图片高"
              disabled={disabled}
              inputMode="numeric"
              maxLength={4}
              value={h}
              onChange={(e) => change(w + sep + e.target.value)}
            />
          </label>
        </div>
      )}
      {frame.error && (
        <p className="note" role="alert">
          {frame.error}
        </p>
      )}
    </div>
  )
}
