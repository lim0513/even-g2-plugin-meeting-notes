// 按像素折行。字宽来自官方的 @evenrealities/pretext（照固件 LVGL 的字库和字距算，见 font-measurement skill）。
//
// 为什么要自己折行、而不是交给固件：字幕要显示「最后 N 行」，得自己数行数。原先按「半角＝1 列、全角＝2 列、一行 55 列」估，
// 字库是比例宽度，只好少放一个字留余量，右边总空着 30–40px（用户问过两次那条空白是干嘛的）。按像素量就能填满。
//
// 实测对得上：pretext 给的「1」8px、其他数字 12px、汉字 20px，和根 CLAUDE.md 里放大截图数出来的一样。
//
// 规则：
//   - 一行的像素宽度不超过 maxWidth - MARGIN（留几像素，防固件和库差一点点；溢出的话固件会自己再折一次，行数就数错了）
//   - 拉丁字母按词折（在空格处断）；一个词比一行还长才在词中间断
//   - 避头：、。，）」等不放在行首 —— 把上一行最后一个字一起带下来（追い出し）
//   - 避尾：「（『等不放在行尾 —— 带到下一行
import { getTextWidth } from '@evenrealities/pretext'

/** 屏幕宽 */
export const SCREEN_W = 576
/** 每行少用这么几像素 */
const MARGIN = 4

/** 不放在行首的字：收尾的标点、括号、长音、小假名 */
const NO_START = new Set(Array.from('、。，．,.!?！？)）」』】〕〉》〗］}”’"\'：；:;…‥ー〜～・ゝゞヽヾ々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ%％'))
/** 不放在行尾的字：开头的括号、引号 */
const NO_END = new Set(Array.from('(（「『【〔〈《〖［{“‘'))

const isSpace = (ch: string) => ch === ' '
/** 拉丁字母、数字这类「词里的字」：在它们中间断行要先找空格 */
const isWordChar = (ch: string) => /[0-9A-Za-zÀ-ɏͰ-ϿЀ-ӿ'’\-]/.test(ch)

/** 一段文字的单行像素宽度 */
export const textWidth = (s: string): number => getTextWidth(s)

/**
 * 把 text 折成每行不超过 maxWidth 像素的若干行。文本里自带的 '\n' 也算换行。
 * 行首的空格丢掉（固件也会丢）
 */
export function wrapPx(text: string, maxWidth = SCREEN_W): string[] {
  const limit = maxWidth - MARGIN
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line: string[] = []
    /** line 现在的像素宽度。逐字累加：每个字的宽度只和它后面那个字有关（字距），所以加一个字的增量＝ w(前一字+ch) − w(前一字) */
    let w = 0
    const chars = Array.from(para)
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      if (!line.length && isSpace(ch)) continue
      const prev = line.length ? line[line.length - 1] : ''
      const add = prev ? getTextWidth(prev + ch) - getTextWidth(prev) : getTextWidth(ch)
      if (w + add <= limit) { line.push(ch); w += add; continue }
      // 放不下 ch：决定在哪儿断
      if (isSpace(ch)) { out.push(line.join('')); line = []; w = 0; continue }
      let carry: string[] = []
      if (isWordChar(ch)) {
        // 词的中间：退到这一行最后一个空格（空格本身丢掉）。整行就是一个词才硬断
        const sp = line.lastIndexOf(' ')
        if (sp > 0) { carry = line.slice(sp + 1); line = line.slice(0, sp) }
      } else if (NO_START.has(ch) && line.length > 1) {
        // 避头：标点不独自起行，把前一个字一起带下去（前一个字也是避头字的话继续往前带，最多带 3 个）
        let k = line.length - 1
        while (k > 1 && NO_START.has(line[k]) && line.length - k < 3) k--
        carry = line.slice(k)
        line = line.slice(0, k)
      }
      // 避尾：行尾是开头括号的话也带下去
      while (line.length > 1 && NO_END.has(line[line.length - 1])) carry.unshift(line.pop()!)
      out.push(line.join(''))
      line = [...carry, ch]
      // 带下来的加上 ch 还放不下（极少见：一个超长的词）：按字硬断
      while (line.length > 1 && getTextWidth(line.join('')) > limit) {
        let k = line.length - 1
        while (k > 1 && getTextWidth(line.slice(0, k).join('')) > limit) k--
        out.push(line.slice(0, k).join(''))
        line = line.slice(k)
      }
      w = getTextWidth(line.join(''))
    }
    out.push(line.join(''))
  }
  return out
}

/** 折行后只保留最后 rows 行（字幕：最新的字最重要） */
export function lastLinesPx(text: string, rows: number, maxWidth = SCREEN_W): string[] {
  return wrapPx(text, maxWidth).slice(-rows)
}
