// Soniox 实时 token 流 → 逐字稿。纯逻辑，不依赖 SDK，可单测。
//
// 按官方文档（WebSocket API / Speech-to-text translation / Speaker diarization）：
//
//   - token 是子词级（"How" "'re" " are"），**不是**整句
//   - is_final=false 的 token 是临时的，**每次响应整组重发**，会被改写或消失；
//     is_final=true 的只发一次，之后永不变
//   - 开翻译后 translation_status：
//       original    说话的原文，会被翻译
//       translation 译文（没有 start_ms/end_ms；带 source_language）
//       none        说话的原文，但**不翻译**（语言不在翻译配置里，比如用户自己说中文）
//     原文先到，译文按块跟在后面，**两者不一一对应、也不对齐**
//   - 开说话人区分后每个 token 带 speaker: "1" "2" …（单会话最多 15 人，实时模式会跳变）
//   - 开 enable_language_identification 后每个 token 带 language
//   - 开端点检测时会出现特殊 token "<end>"（本插件不开端点检测，但要能忽略它）
import { t, person } from '../i18n.ts'

// token / 响应的形状在 even-kit/soniox（和 hear 同一份）
export type { SonioxToken, SonioxResponse } from 'even-kit/soniox'
import type { SonioxResponse } from 'even-kit/soniox'

/** 一段发言：同一说话人连续说的话。原文与译文各自累积，未定稿部分单独放 */
export type Utterance = {
  speaker: string
  src: string     // 已定稿的原文（original / none）
  dst: string     // 已定稿的译文（translation；none 的原文也镜像到这里，见 feed）
  nfSrc: string   // 未定稿原文（每次响应整组替换）
  nfDst: string
  /** 这段话在录音里的起点（毫秒）。token 的 start_ms 进来前已换成绝对位置（soniox.ts 的 tagSegment） */
  startMs?: number
  /**
   * 句子级的时间标记：[src 里的字符下标, 录音毫秒]。一句话的第一个 token 进来时记一条。
   * 记录画面播放时按它**逐句高亮**；跳转只按发言段（startMs），不按句子
   */
  marks?: [number, number][]
}

/**
 * 上一句已经说完 → 下一个 token 算新一句的开头。
 *   。？！?!  一律算句末
 *   .         只有后面有空白才算：英文句子之间有空格（下一个 token 以空格开头，或 src 已以空白收尾），
 *             而「16.3」「v0.2」的点后面直接跟字。原来把 . 也一律当句号，小数被切成了两句（用户实测）
 */
const STRONG_END = /[。？！?!]\s*$/
const DOT_END = /\.\s*$/
export function startsSentence(prev: string, next: string): boolean {
  if (prev.trim() === '' || STRONG_END.test(prev)) return true
  return DOT_END.test(prev) && (/\s$/.test(prev) || /^\s/.test(next))
}

/** <end> <fin> 这类尖括号控制 token */
const CONTROL = /^<[a-z]+>$/
const stripControl = (s: string) => s.replace(/<(?:end|fin)>/g, '')

export class Transcript {
  readonly utterances: Utterance[] = []
  /** 译文目标语言；translation_status=none 且 language 等于它的 token 直接当译文用。设置里可改 */
  target: string
  /**
   * 眼镜字幕（srcText / dstText）每段开头带不带「人物N：」。**只管眼镜**：手机页面、记录、导出、
   * 发给 AI 的摘录都走 label()，一直带（0.4.21 以前这个开关把那几处也一起关了）
   */
  showLabels = true
  /**
   * 说话人键 → 显示序号。键可能带段号（"2.1" = 第 2 个会话里的 speaker 1，
   * 新会话编号会重置），按首次出现顺序给人物编号，和段无关。会后再对应到真名。
   */
  private speakerNo = new Map<string, number>()

  /** 用户给说话人起的名字（键同 speaker）。两个键填同一个名字＝合并显示 */
  names: Record<string, string> = {}

  label(speaker: string): string {
    const named = this.names[speaker]
    if (named) return named
    let n = this.speakerNo.get(speaker)
    if (n === undefined) { n = this.speakerNo.size + 1; this.speakerNo.set(speaker, n) }
    return person(n)
  }

  /** 眼镜字幕的段首。关着也照样过一遍 label()：编号按首次出现的顺序给，不能因为眼镜上不显示就乱掉 */
  private prefix(speaker: string): string {
    const l = this.label(speaker)
    return this.showLabels ? l + t('person.sep') : ''
  }

  constructor(target = 'zh') {
    this.target = target
  }

  /**
   * 未定稿 token 里、说话人和现有段对不上的那部分。
   * 实时模式的 speaker 标签在未定稿 token 上会短暂跳变（官方文档明说"temporary
   * speaker switches that stabilize"）。曾经让它们也开新段，结果一个闪过又消失的
   * 临时 token 把同一个人的一句话切成了两段（实测）。所以**只有定稿 token 才开段**，
   * 跳变的未定稿只作为临时尾巴显示，下一次响应就整组替换。
   */
  pending: { speaker: string; src: string; dst: string }[] = []

  /** 找这个 token 该落到哪一段；只有 final 允许开新段 */
  private current(speaker: string | undefined, forTranslation: boolean, allowNew: boolean): Utterance | null {
    const last = this.utterances[this.utterances.length - 1]
    // 译文可能在换人之后才到：按 speaker 回找同一个人的最后一段
    if (forTranslation && speaker !== undefined) {
      for (let i = this.utterances.length - 1; i >= 0; i--) {
        if (this.utterances[i].speaker === speaker) return this.utterances[i]
      }
    }
    if (last && (speaker === undefined || last.speaker === speaker)) return last
    if (!allowNew) return null
    const u: Utterance = { speaker: speaker ?? last?.speaker ?? '?', src: '', dst: '', nfSrc: '', nfDst: '' }
    this.utterances.push(u)
    return u
  }

  private pendingOf(speaker: string) {
    let p = this.pending.find((x) => x.speaker === speaker)
    if (!p) { p = { speaker, src: '', dst: '' }; this.pending.push(p) }
    return p
  }

  feed(res: SonioxResponse): void {
    for (const u of this.utterances) { u.nfSrc = ''; u.nfDst = '' }
    this.pending = []
    for (const t of res.tokens) {
      // 控制 token：端点检测的 <end>、手动定稿的 <fin>（实测会原样出现在 text 里），都不是内容
      if (CONTROL.test(t.text)) continue
      const isTranslation = t.translation_status === 'translation'
      // none：没被翻译的原话。语言正好是目标语言时（用户自己说中文）**只进译文栏**——
      // 原文栏只放需要翻译的外语，否则中文出现在"原文"里像是被当成了日语（用户实测指出）
      const mirror = t.translation_status === 'none' && t.language === this.target
      if (t.is_final) {
        const u = this.current(t.speaker, isTranslation, true)!
        // 时间标记：只有说出来的话（original / none）带 start_ms，译文没有
        if (!isTranslation && t.start_ms !== undefined) {
          if (u.startMs === undefined) u.startMs = t.start_ms
          if (!mirror && startsSentence(u.src, t.text)) (u.marks ??= []).push([u.src.length, t.start_ms])
        }
        if (isTranslation || mirror) u.dst += t.text
        else u.src += t.text
      } else {
        const u = this.current(t.speaker, isTranslation, false)
        if (u) {
          if (isTranslation || mirror) u.nfDst += t.text
          else u.nfSrc += t.text
        } else {
          const p = this.pendingOf(t.speaker ?? '?')
          if (isTranslation || mirror) p.dst += t.text
          else p.src += t.text
        }
      }
    }
  }

  /** 原文全文：每段一行，「人物N：」开头，末尾接未定稿部分 */
  srcText(): string {
    return this.utterances
      .filter((u) => u.src || u.nfSrc)
      .map((u) => this.prefix(u.speaker) + u.src + u.nfSrc)
      .concat(this.pending.filter((p) => p.src).map((p) => this.prefix(p.speaker) + p.src))
      .join('\n')
  }

  dstText(): string {
    return this.utterances
      .filter((u) => u.dst || u.nfDst)
      .map((u) => this.prefix(u.speaker) + u.dst + u.nfDst)
      .concat(this.pending.filter((p) => p.dst).map((p) => this.prefix(p.speaker) + p.dst))
      .join('\n')
  }

  /**
   * 结束时把还没定稿的尾巴当定稿收下：服务端没来得及定稿的那几个词，
   * 丢掉比留着错一两个字更糟。只在会话已经结束、不会再有响应覆盖它们时调用。
   */
  flushPending(): void {
    for (const u of this.utterances) {
      u.src += u.nfSrc; u.dst += u.nfDst
      u.nfSrc = ''; u.nfDst = ''
    }
    for (const p of this.pending) {
      if (p.src || p.dst) this.utterances.push({ speaker: p.speaker, src: p.src, dst: p.dst, nfSrc: '', nfDst: '' })
    }
    this.pending = []
  }

  clear(): void {
    this.utterances.length = 0
    this.pending = []
    this.speakerNo.clear()
    this.names = {}
  }

  /** 续录：把存盘的定稿段和名字灌回来，后面的 token 接着往后追加 */
  load(rows: { speaker: string; src: string; dst: string; startMs?: number; marks?: [number, number][] }[], names: Record<string, string> = {}): void {
    this.clear()
    // 旧记录里可能混着 <fin>（修过滤之前存的），灌回来时顺手清掉
    for (const r of rows) this.utterances.push({ ...r, src: stripControl(r.src), dst: stripControl(r.dst), nfSrc: '', nfDst: '' })
    this.names = { ...names }
  }
}
