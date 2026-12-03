// 眼镜字幕布局。不依赖 SDK，可单测。
//
// 5 个容器，位置和行数在建页时定死 —— textContainerUpgrade 只能换文字和亮度，
// 挪不了位置。每块行数固定，装不下就只留末尾。
//
//   header  1 行   ■ REC 00:12 ／ || 已暂停 00:12
//   mic     1 行   同一行右端：当前麦克风（眼镜／手机）。单独一个容器才能靠右对齐
//   src     3 行   原文（含未定稿部分）            亮度 2
//   dst     6 行   译文（含未定稿部分）            亮度 4
//
//   capture 全幅 × 底部 28px，内容一个全角空格，**只负责收手势**（isEventCapture）。
//           叠在 dst 的最后一行上，什么都不画，所以不占译文的行数。和 hear 同一做法。
//           原先挂在 header 上，理由是"顶栏正好一行，滚不动" —— 错的：用户实测一滑
//           顶栏的字就被固件平移。本插件不用滑动，但误滑免不了。
// 没有底栏：异常提示放 header（「! 重连中」）。
// 原文和译文都是**连续滚动的流**：各自显示最近几行，换人时换行。
// 不按"上一句/当前句"分块 —— 译文比原文晚一拍，分块反而会让两边对不上。

export const C = {
  header: { id: 1, name: 'header' },
  src: { id: 2, name: 'src' },
  dst: { id: 3, name: 'dst' },
  mic: { id: 4, name: 'mic' },
  capture: { id: 5, name: 'capture' },
} as const

export type Block = keyof typeof C
/** 有内容、需要更新的块。capture 不更新 */
export type ContentBlock = Exclude<Block, 'capture'>
export const CONTENT_BLOCKS: ContentBlock[] = ['header', 'src', 'dst', 'mic']

/** textColor 0–4 */
export const DIM = 1
export const MID = 2
export const WARN = 3
export const BRIGHT = 4

/** 容器内部行距（实测，见根 CLAUDE.md） */
const INNER = 28

export const ROWS = { src: 3, dst: 6 } as const

export const BOX: Record<Block, { x: number; y: number; w: number; h: number }> = {
  header: { x: 0, y: 0, w: 420, h: 30 },
  mic: { x: 426, y: 0, w: 150, h: 30 },               // 右端，容器左对齐，所以宽度按最长的 'Glasses' 定
  src: { x: 0, y: 32, w: 576, h: INNER * ROWS.src },      // 32..116
  dst: { x: 0, y: 120, w: 576, h: INNER * ROWS.dst },     // 120..288
  capture: { x: 0, y: 288 - INNER, w: 576, h: INNER },
}

export type Screen = Record<ContentBlock, string> & { dim: Record<ContentBlock, number> }

/**
 * 一行能放多少列（半角＝1、全角＝2）。**估算值。**
 * 模拟器截图量出一个汉字约 20px，576px 能放 28 个；取 27 个（55 列）留余量 ——
 * 字库是比例宽度，一行全是宽字时会溢出，溢出后固件自己折行，我们的"最后 N 行"就数错了。
 * 真机字库待验。
 */
export const COLS = 55

const colsOf = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0
  return c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3)
    || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60)
    || (c >= 0xffe0 && c <= 0xffe6)) ? 2 : 1
}

/** 按列宽折行；文本里自带的 '\n' 也算换行 */
export function wrap(text: string, cols = COLS): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    let w = 0
    for (const ch of para) {
      const cw = colsOf(ch)
      if (w + cw > cols) { out.push(line); line = ''; w = 0 }
      line += ch
      w += cw
    }
    out.push(line)
  }
  return out
}

/**
 * 折行后只保留最后 rows 行（最新的字最重要）。
 * 不加「…」记号：换一个字进去会把「人物3」截成「…物3」，比不加更难读；
 * 行首是半句话本身就说明前面被截了。
 */
export function lastLines(text: string, rows: number, cols = COLS): string {
  return wrap(text, cols).slice(-rows).join('\n')
}
