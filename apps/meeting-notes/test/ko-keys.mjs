// node test/ko-keys.mjs
//
// 韩语表（src/i18n-ko.ts）和主表（src/i18n.ts）对不对得上。韩语单独一个文件，主表加了键它不会跟着报错
// —— 缺的键运行时悄悄退回英语，界面上就是韩语里夹一句英语，没人会报。所以机器查：
//   1. 主表有的键韩语表都有，韩语表没有主表之外的键（改名、删键后留下的）
//   2. 占位符（{n}、{e}…）和英语一致：少一个，那个值就显示不出来；多一个，界面上露出花括号
//   3. <b> 标签个数和英语一致，开闭成对
//   4. 菜单名不超过 32 字节（超了整页建不出来，见根 CLAUDE.md）
import { TABLE } from '../src/i18n.ts'
import { KO } from '../src/i18n-ko.ts'

const errs = []
const vars = (s) => [...s.matchAll(/[{]([a-z]+)[}]/g)].map((m) => m[1]).sort().join(',')
const count = (s, sub) => s.split(sub).length - 1
const bytes = (s) => new TextEncoder().encode(s).length

for (const k of Object.keys(TABLE)) {
  if (!(k in KO)) { errs.push(`缺键：${k}`); continue }
  const en = TABLE[k].en
  const ko = KO[k]
  if (!ko.trim() && en.trim()) errs.push(`空值：${k}`)
  if (vars(en) !== vars(ko)) errs.push(`占位符对不上：${k}  en={${vars(en)}}  ko={${vars(ko)}}`)
  if (count(en, '<b>') !== count(ko, '<b>') || count(ko, '<b>') !== count(ko, '</b>')) errs.push(`<b> 对不上：${k}`)
  if (ko.includes('(s)')) errs.push(`韩语不写复数的 (s)：${k}`)
  if (k.startsWith('menu.') && bytes(ko) > 32) errs.push(`菜单名超过 32 字节：${k}（${bytes(ko)}）`)
}
for (const k of Object.keys(KO)) if (!(k in TABLE)) errs.push(`多余的键：${k}`)

if (errs.length) {
  console.error(`  FAIL  韩语表 ${errs.length} 处对不上`)
  for (const e of errs) console.error('    ' + e)
  process.exit(1)
}
console.log(`  PASS  韩语表 ${Object.keys(KO).length} 个键、占位符、标签都对得上`)
