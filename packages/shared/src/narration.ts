// Keep the book's historical free-text field portable. Unknown values remain editable.
export const voices = [
  ['自由叙事', '自由叙事', '按场景换视角'],
  ['一三交替', '一三交替', '我与他交错讲述'],
  ['第一人称', '第一人称', '我推开了门。'],
  ['第二人称', '第二人称', '你推开了门。'],
  ['第三人称有限视角', '第三人称', '他推开了门。'],
  ['自定义', '自己定', '写下切换规则'],
] as const
const ensembleMark = '群像叙事 · '
const customMark = '自定义：'
export function voiceParts(raw: string) {
  const ensemble = raw.startsWith(ensembleMark) || raw === '群像叙事' || raw === '群像'
  const content = raw.startsWith(ensembleMark) ? raw.slice(ensembleMark.length) : ensemble ? '自由叙事' : raw
  const item = voices.find((v) => v[0] === content)
  const custom = item ? '' : content.startsWith(customMark) ? content.slice(customMark.length) : content
  const mode = item?.[0] ?? '自定义'
  return { ensemble, mode, custom, label: (ensemble ? '群像 · ' : '') + (item?.[1] ?? '自定义') }
}
export function voiceValue(mode: string, ensemble: boolean, custom: string) {
  return (ensemble ? ensembleMark : '') + (mode === '自定义' && custom ? customMark + custom : mode)
}
export function narration(value: string, phase: 'plan' | 'prose' | 'excerpt' = 'prose') {
  const { mode, ensemble, custom } = voiceParts(value)
  const rule = {
    自由叙事:
      '由故事决定叙述人和人称。可在第一、第二、第三人称间自然切换，也可以保持一种写法，不为变化而变化。',
    一三交替:
      '以第一人称写亲历，以第三人称跟随另一条人物线或呈现外部情景，在合适的章节或场景交界交替。不要机械地逐段轮换。',
    第一人称: '由“我”讲述亲历、记忆与推断。明确每个“我”的身份。',
    第二人称: '用“你”指代故事中的视角人物，写出此人的行动、感受和选择。不要把读者当成聊天对象。',
    第三人称有限视角: '以第三人称贴近当前视角人物，只写其所见、所想与有依据的判断。',
    自定义: custom.trim() || '按人物与场景选择合适的讲述方式。',
  }[mode]
  return [
    '【本书叙事】' + mode + '。' + rule,
    ensemble
      ? '群像叙事。让多位主要人物各有目标、抉择和代价，轮流成为场景中心。各条线因事件交汇，不把其他人物只当陪衬。'
      : '',
    phase === 'plan'
      ? '在章纲的 pacing_and_tone 里标明本章由谁讲、用何种人称，必要时注明切换点。'
      : phase === 'excerpt'
        ? '改写服从本次明确要求，默认沿用选段所在场景的叙述者与人称。'
        : '续写断点先接住当前叙述者。读者明确指定本章写法时优先执行，旧草纲与新偏好冲突时以新偏好为准。',
    '转场时用称谓、动作或时空线索交代视角变化。人物只知道自己经历或获知的事，不因切换视角共享秘密。',
  ]
    .filter(Boolean)
    .join('\n')
}
