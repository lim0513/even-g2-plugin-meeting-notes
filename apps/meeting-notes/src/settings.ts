// 用户设置：模型 + 持久化（只存 SDK 存储，见 kv.ts）。
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { kvGet, kvSet } from 'even-kit/kv'
import { LANG_CODES } from 'even-kit/languages'
import type { SonioxRegion } from 'even-kit/soniox'
import { DEFAULT_MODEL, type AiProvider, type AiModelInfo } from './ai.ts'

export type Settings = {
  /** 界面语言：'auto'＝跟手机，或 zh / ja / en（i18n.ts） */
  lang: string
  apiKey: string
  /**
   * apiKey 属于哪个 Soniox 区域（'' 美国、jp、eu、in）。保存 Key 时探好记下（main.ts 的 onSave），连接时直接用。
   * 没有＝还没探过（0.4.8 以前存的设置，启动时补探一次）。只由 main.ts 写：手机页每次从头拼设置，不带它
   */
  region?: SonioxRegion
  /** 翻译目标语言（Soniox 语言码，见 languages.ts）；空串＝不翻译，只记录原文 */
  target: string
  /** 会议里会出现的语言，逗号分隔的语言码 → language_hints。只是提示不是限定，别的语言照样识别 */
  hints: string
  /** 默认眼镜：免手持；手机麦适合放桌子中央的大会议 */
  mic: 'phone' | 'glasses'
  /** 眼镜上是否显示原文（原始语言，Soniox 自动识别） */
  showSrc: boolean
  /** 眼镜字幕上是否显示「人物N：」。只管眼镜：手机页面、记录、导出一直带（0.4.21 起；之前连那几处一起关） */
  speakerLabels: boolean
  /** 眼镜上少显示几行：原文 1 行 + 译文 3 行、紧跟顶栏（面对面说话时不挡对方的脸）。默认关＝全屏 3 + 6 行 */
  compact: boolean
  /**
   * 只录音：开会时不连 Soniox 实时接口（省用量），会后在记录画面点「精修」或「翻译」再出文字。
   * 开始录音时勾选，记住上次的选择；眼镜长按开始也按它来
   */
  recordOnly: boolean
  // ── Soniox context 的四个字段（官方文档 /docs/stt/concepts/context），都是原样文本，发送前再解析 ──
  /** context.terms：人名、公司名、产品名等生僻词，逗号分隔 */
  terms: string
  /** context.translation_terms：固定译法，每行「原文=译文」 */
  translationTerms: string
  /** context.general：键值对，每行「键=值」（topic、speakers、dialect…） */
  general: string
  /** context.text：自由文本背景（议程、上次纪要） */
  text: string
  // ── 「抓要点」用的 AI（ai.ts）：两家各自一把 Key、一个模型，用哪家看 aiProvider ──
  aiProvider: AiProvider
  claudeKey: string
  claudeModel: string
  openaiKey: string
  openaiModel: string
  /** 上次用各家的 Key 查到的模型列表：下次打开设置先显示它，查到新的再换 */
  claudeModels?: AiModelInfo[]
  openaiModels?: AiModelInfo[]
}

export const DEFAULTS: Settings = {
  lang: 'auto',
  apiKey: '',
  target: 'zh',
  hints: 'ja, zh',
  mic: 'glasses',
  showSrc: true,
  speakerLabels: true,
  compact: false,
  recordOnly: false,
  terms: '',
  translationTerms: '',
  general: '',
  text: '',
  aiProvider: 'anthropic',
  claudeKey: '',
  claudeModel: DEFAULT_MODEL.anthropic,
  openaiKey: '',
  openaiModel: DEFAULT_MODEL.openai,
}

/** 当前选的那家的 Key 和模型；没填 Key 返回 null（＝抓要点不可用） */
export function aiConfig(s: Settings): { provider: AiProvider; apiKey: string; model: string } | null {
  const p = s.aiProvider
  const apiKey = p === 'anthropic' ? s.claudeKey : s.openaiKey
  const model = p === 'anthropic' ? s.claudeModel : s.openaiModel
  return apiKey ? { provider: p, apiKey, model: model || DEFAULT_MODEL[p] } : null
}

/** 把设置里的文本解析成 Soniox 的 context 对象；空字段不带 */
// context 的组装在 even-kit/soniox（和 hear 同一份）
export { buildContext } from 'even-kit/soniox'

const KEY = 'meeting.settings.v1'

/** 手机系统语言 → Soniox 语言码（zh-CN → zh，ja-JP → ja）；不在支持表里返回 null */
export function phoneLang(): string | null {
  const tag = (typeof navigator !== 'undefined' && navigator.language) || ''
  const code = tag.toLowerCase().split(/[-_]/)[0]
  return LANG_CODES.has(code) ? code : null
}

/** 没保存过设置时的默认值：翻译目标跟手机语言，提示＝日语 + 手机语言 */
export function initialDefaults(): Settings {
  const pl = phoneLang()
  const target = pl ?? DEFAULTS.target
  const hints = [...new Set(['ja', target])].join(', ')
  return { ...DEFAULTS, target, hints }
}

export async function loadSettings(bridge: EvenAppBridge): Promise<Settings> {
  const raw = await kvGet(bridge, KEY)
  if (raw) {
    try { return { ...initialDefaults(), ...(JSON.parse(raw) as Partial<Settings>) } } catch { /* 当作没存过 */ }
  }
  return initialDefaults()
}

export function saveSettings(bridge: EvenAppBridge, s: Settings): Promise<boolean> {
  return kvSet(bridge, KEY, JSON.stringify(s))
}
