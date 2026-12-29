export const seedKey = 'weiwan.genesis.premise'
export const undoKey = 'weiwan.genesis.original'
const ideas = [
  '一座只在退潮时开门的邮局，今天收到了一封从十年前寄来的求救信。',
  '每个人出生时都会分到一颗星，只有她的那颗，昨天忽然熄灭了。',
  '京城最好的修书匠，能从残卷里找回一段被所有人忘掉的往事。',
  '公路尽头有家旅馆，住客醒来时，总会交换一段人生。',
  '开往火星的末班船上，有个乘客带着一整座森林的梦。',
  '小镇停电的那个夏夜，废弃电台开始播报明天的新闻。',
  '退休的捉妖师开了一家面馆，每晚只接待一位故人。',
  '有人从画里偷走了长安城的雪，只有一个卖炭的孩子记得冬天。',
]

export function anotherIdea(seed: string, choices = ideas) {
  const others = choices.filter((i) => i !== seed)
  return others[Math.floor(Math.random() * others.length)]
}
