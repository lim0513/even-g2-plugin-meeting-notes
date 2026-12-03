// even-kit/wrap 的测试：node test/wrap.test.ts（Node 24 直接跑 .ts）
//
// 只能证明「按 pretext 的字宽，每行都不超宽、规则自洽」。字宽本身对不对、固件会不会再折一次，
// 得在模拟器／真机上看（根 CLAUDE.md：单元测试只能证明模型自洽）
import { getTextWidth } from '@evenrealities/pretext'
import { wrapPx, SCREEN_W } from '../src/wrap.ts'

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : '\n        ' + detail}`)
  if (!ok) failed++
}

const W = SCREEN_W
const SAMPLES = [
  '那么，我们从下周报价的事情开始吧。上周发给您的规格书，您确认过了吗？第一点是交货期。三月底这个时间，是包括验收在内的日程吗？',
  'では、来週の見積もりの件から始めましょう。先週お送りした仕様書、ご確認いただけましたか。はい、拝見しました。二点ほど確認したいところがあります。',
  'The delivery at the end of March does not include acceptance testing, which we expect in the first week of April. Supercalifragilisticexpialidocious-and-then-some-more-words-without-spaces.',
  'De levering eind maart is exclusief de acceptatietest, die we in de eerste week van april verwachten.',
  '「承知しました」と言ってください。（確認済み）次は「二点目」です。',
  '23:13 発 11番線 1111111111111111111111111111111111111111111111111111111111111111111111',
]

// 1. 每行不超宽
for (const s of SAMPLES) {
  const lines = wrapPx(s, W)
  const widest = Math.max(...lines.map(getTextWidth))
  check(`不超宽：${s.slice(0, 16)}…（${lines.length} 行，最宽 ${widest}px）`, widest <= W, lines.map((l) => `${getTextWidth(l)} ${l}`).join('\n        '))
}

// 2. 字一个不丢（行首的空格和断行处的空格可以丢）
for (const s of SAMPLES) {
  const strip = (x: string) => x.replace(/ /g, '')
  check(`不丢字：${s.slice(0, 16)}…`, strip(wrapPx(s, W).join('')) === strip(s))
}

// 3. 避头：行首不是收尾标点
const NO_START = '、。，．,.!?！？)）」』：；'
for (const s of SAMPLES) {
  const bad = wrapPx(s, W).slice(1).filter((l) => NO_START.includes(Array.from(l)[0] ?? ''))
  check(`行首无标点：${s.slice(0, 16)}…`, bad.length === 0, bad.join(' | '))
}

// 4. 避尾：行尾不是开头括号
for (const s of SAMPLES) {
  const bad = wrapPx(s, W).filter((l) => '（「『'.includes(Array.from(l).at(-1) ?? ''))
  check(`行尾无开括号：${s.slice(0, 16)}…`, bad.length === 0, bad.join(' | '))
}

// 5. 英文按词断：除了超长词，行尾不是半个词
{
  const lines = wrapPx(SAMPLES[2], W)
  const words = new Set(SAMPLES[2].split(' '))
  const broken = lines.slice(0, -1).filter((l) => { const last = l.split(' ').at(-1)!; return !words.has(last) && last.length < 30 })
  check('英文按词断', broken.length === 0, broken.join(' | '))
}

// 6. 填得够满：汉字一行 28 个（20px × 28 = 560 ≤ 572），原来只放 27 个
{
  const lines = wrapPx('一'.repeat(100), W)
  check(`汉字一行 ${Array.from(lines[0]).length} 个`, Array.from(lines[0]).length === 28)
}

// 7. 逐字累加的宽度和整行重量一致（字距的增量算法）
{
  const s = SAMPLES.join('')
  let ok = true
  for (const l of wrapPx(s, 300)) if (getTextWidth(l) > 300 - 4) ok = false
  check('窄宽度 300px 也不超', ok)
}

// 8. 文本里的换行照留
check('保留换行', wrapPx('第一行\n第二行', W).length === 2)

if (failed) { console.log(`\n${failed} 项失败`); process.exit(1) }
