// 会议字幕。
//
// 现状（DESIGN.md §12）：
//   M1 录音 —— 麦克风 → 实时 Opus → 每 60 秒落一段到 SDK 存储 → 冷启动续录 → 列表 → 导出 ogg
//   M2 实时 —— 有 Key 时音频同时推给 Soniox（soniox.ts），token 进组装器上眼镜
//   M3 改名、会议背景；M4 前半 —— Soniox 异步精修（soniox-async.ts）
//   没 Key 时只录音；开发期没 Key 则跑 demo-feed.ts 的假推送看显示效果
//
// 持久化全部走 SDK 存储（storage/sdkstore.ts）：真机上浏览器存储不跨启动（端口每次变）。
import {
  waitForEvenAppBridge,
  TextContainerProperty,
  TextContainerUpgrade,
  OsEventTypeList,
  EventSourceType,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import {
  C, boxes, CONTENT_BLOCKS, ROWS, ROWS_COMPACT, DIM, MID, BRIGHT, lastLines, wrap,
  type Block, type ContentBlock, type Screen,
} from './layout.ts'
import { Transcript } from './core/tokens.ts'
import { toPcm } from 'even-kit/pcm'
import { mountPage, blank, menuOf, menuSignature, type MenuItem } from 'even-kit/page'
import { eventTypeOf } from 'even-kit/events'
import { loadSettings, saveSettings, buildContext, aiConfig, type Settings } from './settings.ts'
import { extract, listModels, modelChoices, pickModel, type AiRun } from './ai.ts'
import { parseHints } from 'even-kit/languages'
import { mountUi, setStatus, setTranscript, setRecording, setMeetings, setNote, showDetail, setPlayer, setAi, setModelList, setLivePhotos, toast } from './ui.ts'
import { SdkStore } from './storage/sdkstore.ts'
import { Meetings, type Meeting, type MeetingPhoto } from './storage/meetings.ts'
import { shrinkImage } from 'even-kit/image'
import { shareOrDownload, cannotSaveFiles, isAndroid, type ShareResult } from './storage/share.ts'
import { buildHtml } from './storage/html.ts'
import { saveViaCompanion } from './storage/companion.ts'
import { buildOgg, exportAudio, photosWithBytes, shareDocx, shareHtml, safeName } from './storage/export.ts'
import { buildDocx } from './storage/docx.ts'
import { describe } from './storage/share.ts'
import { saveTranscript, loadTranscript, transcriptText, copyText, labeler, type SavedTranscript } from './storage/transcript.ts'
import { Recorder } from './recorder.ts'
import { SonioxSession, detectSonioxRegion, tagSegment } from 'even-kit/soniox'
import { watchBattery, type Battery } from 'even-kit/battery'
import { transcribeAsync } from './soniox-async.ts'
import { SCRIPT, runFake } from './demo-feed.ts'
import { t, t as i18n, setLang, getLang, resolveLang } from './i18n.ts'

// ── 模块顶层状态：**全部在 mount 之前声明**（根 CLAUDE.md：TDZ 坑踩过两次）──
let showSrc = true
/** 眼镜上现在建着的是不是精简布局（行数在建页时定死，换一套要整页重建） */
let mountedCompact = false
let notice = ''           // 异常/提示，接在 header 后面（没有底栏）
/** 眼镜电量（真机才有，模拟器不发）；低到 20%／10% 各提醒一次，充上电复位 */
let battery: Battery | null = null
let batteryWarned = 0
let session: SonioxSession | null = null
let segmentBase = 0       // 跨暂停/续录累计的 Soniox 段号
let silenceStopped = false
let phoneTimer: ReturnType<typeof setTimeout> | null = null
let lastEnded: { title: string; elapsedMs: number; segments: number; recordOnly: boolean } | null = null
let detail: { m: Meeting; t: SavedTranscript } | null = null
/** 录音画面里显示的照片属于哪场会（照片列表本身在 ui.ts 的 setLivePhotos 里） */
let livePhotosFor = ''
/**
 * 「抓要点」的一次问答。scope：live＝正在录的这场（眼镜上盖在字幕上显示 + 录音画面的框），
 * detail＝回看的那场（只在记录画面的框里，不上眼镜）。
 * phase：thinking＝请求发出去了还没回字；writing＝在出字；done／error＝结束，眼镜上再过 AI_HOLD_MS 自动收起
 */
type AiState = { scope: 'live'; phase: 'thinking' | 'writing' | 'done' | 'error'; text: string; info: string; run: AiRun | null; page: number }
let ai: AiState | null = null
let aiTimer: ReturnType<typeof setTimeout> | null = null
const AI_HOLD_MS = 25_000
const AI_PAD = '　'
const transcript = new Transcript('zh')

const bridge = await waitForEvenAppBridge()
let settings: Settings = await loadSettings(bridge)
setLang(resolveLang(settings.lang))
// 开发期：URL 带 ?lang=ja 直接看别的语言（省得在模拟器里点设置）。vite build 时整段被摇掉
if (import.meta.env.DEV) {
  const q = new URLSearchParams(location.search).get('lang')
  if (q) setLang(resolveLang(q))
  // ?demo=1：当没有 Key 处理，跑 demo-feed 的假字幕（出商店截图用，不花 Soniox 的钱）
  if (new URLSearchParams(location.search).get('demo')) settings.apiKey = ''
  // ?reconly=1：按「只录音」开（模拟器里点不到手机页的勾选框）；?reconly=0：存着的设置是只录音时关掉它
  const ro = new URLSearchParams(location.search).get('reconly')
  if (ro) settings.recordOnly = ro !== '0'
  // ?compact=1：眼镜上用精简布局；?labels=0：眼镜字幕不带「人物N：」（同上，省得去手机页点）
  if (new URLSearchParams(location.search).get('compact')) settings.compact = true
  if (new URLSearchParams(location.search).get('labels') === '0') settings.speakerLabels = false
  console.log(`[i18n] navigator=${navigator.language} search=${location.search} setting=${settings.lang} → ${getLang()}`)
}
// 开发期：.env.local 里 VITE_SONIOX_KEY=... 免得每次在模拟器里手输。vite build 时整段被摇掉
// ?demo=1 时不要再从 .env.local 把 Soniox 的 Key 填回去 —— 否则 demo 一边跑假字幕一边真连 Soniox（踩过，白花钱）
const demoMode = import.meta.env.DEV && new URLSearchParams(location.search).has('demo')
if (import.meta.env.DEV && import.meta.env.VITE_SONIOX_KEY && !settings.apiKey && !demoMode) {
  settings.apiKey = String(import.meta.env.VITE_SONIOX_KEY)
}
// 开发期：抓要点的 Key 也从 .env.local 来（VITE_CLAUDE_KEY / VITE_OPENAI_KEY），?ai=openai 切到 OpenAI
if (import.meta.env.DEV) {
  if (import.meta.env.VITE_CLAUDE_KEY && !settings.claudeKey) settings.claudeKey = String(import.meta.env.VITE_CLAUDE_KEY)
  if (import.meta.env.VITE_OPENAI_KEY && !settings.openaiKey) settings.openaiKey = String(import.meta.env.VITE_OPENAI_KEY)
  const p = new URLSearchParams(location.search).get('ai')
  if (p === 'openai' || p === 'anthropic') settings.aiProvider = p
  // ?aimodel=xxx：假装之前选的是这个模型（测「选的模型已下线 → 启动时自动换」）
  const am = new URLSearchParams(location.search).get('aimodel')
  if (am) { if (settings.aiProvider === 'anthropic') settings.claudeModel = am; else settings.openaiModel = am }
}
const store = new Meetings(new SdkStore(bridge))
const recorder = new Recorder(bridge, store, () => { syncRecUi(); void render() })

function container(block: Block, content: string, color: number, capture = 0) {
  const b = boxes(mountedCompact ? ROWS_COMPACT : ROWS)[block]
  return new TextContainerProperty({
    xPosition: b.x, yPosition: b.y, width: b.w, height: b.h,
    borderWidth: 0, borderColor: 0, paddingLength: 0,
    containerID: C[block].id, containerName: C[block].name,
    content: blank(content), textColor: color, isEventCapture: capture,
  })
}

// 菜单跟着「在不在会议里」和界面语言走：没开会时是「开始会议」，录音／暂停时是「结束会议」
// （原先两种状态都挂「结束会议」，没开会时点开菜单看着奇怪 —— 用户反馈）。
// 菜单只能随建页／重建下发，所以 render() 里比签名，变了就整页重建一次（开始、结束各闪一下）
const MENU_MIC = 1, MENU_STOP = 2, MENU_START = 3
const menuItems = (): MenuItem[] => [
  { id: MENU_MIC, name: t('menu.switchMic') },
  recorder.state === 'idle' ? { id: MENU_START, name: t('menu.start') } : { id: MENU_STOP, name: t('menu.stop') },
]
let menuSig = ''

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** 正在录的这场是不是「只录音」。看会议本身，不看设置：开录之后改设置不该中途连上或断开字幕 */
const recOnly = () => !!recorder.meeting?.recordOnly

function applySettings(s: Settings) {
  settings = s
  showSrc = s.showSrc
  transcript.target = s.target
  transcript.showLabels = s.speakerLabels
  if (recorder.state !== 'idle') void recorder.switchSource(s.mic)
  syncRecUi()
}

function syncRecUi() {
  const st = recorder.state
  setRecording(st, recorder.elapsedMs(), recorder.totalBytes(), recorder.meeting?.title ?? '', recorder.canPersist ? '' : t('status.noPersist'))
  const mid = recorder.meeting?.id ?? ''
  if (mid !== livePhotosFor) {
    livePhotosFor = mid
    setLivePhotos(mid, [])
    if (mid) void store.photos(mid).then((l) => { if (livePhotosFor === mid) { setLivePhotos(mid, l); setTranscript(transcript) } })
  }
  if (st === 'recording') {
    const ss = session?.status
    setStatus('rec', !settings.apiKey || recOnly() ? t('status.onlyRec') : ss === 'live' ? t('status.captions') : ss === 'error' ? t('status.captionsStopped') : ss ? t('status.captionsConnecting') : '')
  } else if (st === 'paused') setStatus('paused')
  else setStatus(settings.apiKey ? 'idle' : 'setup', settings.apiKey ? '' : t('status.noKey'))
}

// ── 抓要点（AI）──
/** 最近 10 分钟的逐字稿（没有时间戳的段也算），每行「[人物N] 原话」，最多 3000 字（从末尾截） */
function recentExcerpt(): string {
  const since = recorder.elapsedMs() - 10 * 60_000
  const lines: string[] = []
  for (const u of transcript.utterances) {
    if (u.startMs !== undefined && u.startMs < since) continue
    const text = (u.src || u.dst).trim() + (u.nfSrc || '').trim()
    if (text) lines.push(`[${transcript.label(u.speaker)}] ${text}`)
  }
  for (const p of transcript.pending) if (p.src.trim()) lines.push(`[${transcript.label(p.speaker)}] ${p.src.trim()}`)
  return tailOf(lines.join('\n'), 3000)
}
function tailOf(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(-max)
  const nl = cut.indexOf('\n')
  return nl >= 0 && nl < cut.length - 1 ? cut.slice(nl + 1) : cut
}

/** 眼镜上回答折成几屏（9 行一屏） */
function aiPages(a: AiState): { lines: string[]; pages: number; page: number } {
  const lines = wrap(a.text || (a.phase === 'thinking' ? '...' : ''))
  const rows = ROWS.src + ROWS.dst
  const pages = Math.max(1, Math.ceil(lines.length / rows))
  return { lines, pages, page: Math.min(a.page, pages - 1) }
}
function holdAi(a: AiState) {
  if (aiTimer) clearTimeout(aiTimer)
  aiTimer = setTimeout(() => { if (ai === a) closeAi() }, AI_HOLD_MS)
}
/** 眼镜上翻屏。首尾相接：换方向后的第一下滑动不产生事件（根 CLAUDE.md），一直朝一个方向滑要能到任何一屏 */
function pageAi(dir: 1 | -1) {
  if (!ai || ai.scope !== 'live') return
  const { pages, page } = aiPages(ai)
  if (pages < 2) return
  ai.page = (page + dir + pages) % pages
  if (ai.phase === 'done' || ai.phase === 'error') holdAi(ai)
  void render()
}
/** 收起眼镜上的要点（手机上的框留着，用户自己看完） */
function closeAi() {
  if (aiTimer) { clearTimeout(aiTimer); aiTimer = null }
  if (ai && ai.phase !== 'done' && ai.phase !== 'error') { ai.run?.abort(); setAi(ai.scope, null) }
  ai = null
  void render()
}

/** 问一次。excerpt 空＝没东西可问。detail 的那次不上眼镜，只在记录画面的框里 */
function runExtract(scope: 'live', excerpt: string) {
  const cfg = aiConfig(settings)
  if (!cfg) { setNote(t('ai.noKey'), 'warn'); return }
  if (ai && (ai.phase === 'thinking' || ai.phase === 'writing')) { toast(t('ai.busy'), 'warn'); return }
  if (!excerpt.trim()) { flash(t('g.ai.nothing')); return }
  // 回答语言：有翻译目标就用它（戴眼镜的人读的语言），否则用界面语言
  const lang = settings.target || getLang()
  const mine: AiState = { scope, phase: 'thinking', text: '', info: '', run: null, page: 0 }
  ai = mine
  console.log(`[ai] ${scope} 发送 ${excerpt.length} 字 → ${cfg.provider}/${cfg.model}（${lang}）`)
  setAi(scope, '', t('ai.thinking'))
  mine.run = extract({
    ...cfg, lang, transcript: excerpt,
    onText: (full) => {
      if (ai !== mine) return
      mine.phase = 'writing'
      mine.text = full
      setAi(scope, full, t('ai.writing'))
      void render()
    },
  })
  void render()
  void mine.run.done.then((r) => {
    if (ai !== mine || r.aborted) return
    const sec = (ms: number | null) => (ms === null ? '-' : (ms / 1000).toFixed(1))
    console.log(`[ai] ${r.model} 首字 ${sec(r.firstMs)}s 写完 ${sec(r.totalMs)}s ${r.error ? '出错 ' + r.error.kind + ' ' + r.error.detail : r.text.length + ' 字'}`)
    if (r.error) {
      mine.phase = 'error'
      mine.text = t('ai.err.' + r.error.kind, { e: r.error.detail.slice(0, 80), p: cfg.provider === 'openai' ? 'OpenAI' : 'Claude' })
      setAi(scope, mine.text, t('g.ai.fail').replace(/^> /, ''))
    } else {
      mine.phase = 'done'
      mine.text = r.text.trim()
      mine.info = `${sec(r.firstMs)}/${sec(r.totalMs)}s`
      setAi(scope, mine.text, t('ai.timing', { m: r.model, f: sec(r.firstMs), t: sec(r.totalMs) }))
    }
    void render()
    holdAi(mine)
  })
}

/**
 * 启动时在后台查一次当前这家的模型列表。模型会被官方下线：用户选过之后不再进设置的话，
 * 哪天它没了，抓要点那一下只会报错。所以每次打开都看一眼 —— 选的那个已经不在列表里，就换到默认的并说一声。
 * 查不到（没填 Key、没网、接口被拦）什么都不做
 */
async function checkModel() {
  const cfg = aiConfig(settings)
  if (!cfg) return
  const found = await listModels(cfg.provider, cfg.apiKey)
  console.log('[ai] ' + cfg.provider + ' 模型列表查到 ' + found.length + ' 个')
  if (!found.length) return
  // 查的这几百毫秒里用户可能改过设置：还是同一家、同一把 Key 才写回去
  const now = aiConfig(settings)
  if (!now || now.provider !== cfg.provider || now.apiKey !== cfg.apiKey) return
  const picked = pickModel(cfg.provider, modelChoices(cfg.provider, found), now.model)
  const a = cfg.provider === 'anthropic'
  settings = { ...settings, ...(a ? { claudeModels: found, claudeModel: picked } : { openaiModels: found, openaiModel: picked }) }
  setModelList(cfg.provider, cfg.apiKey, found, picked)
  // 列表每次都存：保存设置那一下列表可能还没查回来（填完 Key 直接点保存），不存的话下次打开设置还是后备的那三个
  void saveSettings(bridge, settings)
  if (picked === now.model) return
  console.log('[ai] 模型 ' + now.model + ' 已不在列表里，换成 ' + picked)
  setNote(t('ai.modelSwitched', { from: now.model, to: picked }), 'warn')
}

/** 顶栏闪一句提示，3 秒后撤掉（期间没被别的提示顶替才撤） */
function flash(msg: string) {
  notice = msg
  void render()
  setTimeout(() => { if (notice === msg) { notice = ''; void render() } }, 3000)
}

/** 眼镜上：正在录、有 live 的要点就盖在字幕上 */
function aiOverlay(): Screen | null {
  if (!ai || ai.scope !== 'live' || recorder.state === 'idle') return null
  const a = ai
  const state = a.phase === 'thinking' ? t('g.ai.thinking') : a.phase === 'writing' ? t('g.ai.writing')
    : a.phase === 'error' ? t('g.ai.fail') : `${t('g.ai.done')} ${a.info}`
  const pg = aiPages(a)
  const rows = ROWS.src + ROWS.dst
  const lines = pg.lines.slice(pg.page * rows, (pg.page + 1) * rows)
  while (lines.length < ROWS.src) lines.push(AI_PAD)
  return {
    header: pg.pages > 1 ? `${state}  ${pg.page + 1}/${pg.pages}  ${t('g.ai.next')}` : state,
    src: lines.slice(0, ROWS.src).join('\n'),
    dst: lines.slice(ROWS.src).join('\n'),
    mic: t('g.ai.close'),
    dim: { header: MID, src: BRIGHT, dst: BRIGHT, mic: DIM },
  }
}

/**
 * 现在该不该用精简布局（原文 1 行 + 译文 3 行）。只在显示字幕的时候用：
 * 要点一屏要 9 行，结束画面的标题和说明要两行，这两处照旧全屏。render() 里和 mountedCompact 对不上就重建
 */
function compactNow(): boolean {
  return settings.compact && recorder.state !== 'idle' && !(ai && ai.scope === 'live')
}

/** 第一行右端：当前麦克风。全角方括号里是已验过的汉字 / ASCII */
const micLabel = () => t(settings.mic === 'phone' ? 'mic.phone.short' : 'mic.glasses.short')

const lowBattery = () => (battery && !battery.charging && battery.level <= 20 ? battery.level : 0)
/** 顶栏右端的电量：平时 85%，充电中 85%+，低了 ! 15%（数字、%、!、+ 都是眼镜字库验过的字） */
const batteryTag = () => (battery ? (lowBattery() ? '! ' : '') + battery.level + '%' + (battery.charging ? '+' : '') : '')

function screen(): Screen {
  const st = recorder.state
  const over = aiOverlay()
  if (over) return over
  if (st === 'idle' && lastEnded) {
    return {
      header: `${t('g.ended')}  ${mmss(lastEnded.elapsedMs)}`,
      src: `${lastEnded.title}\n${lastEnded.recordOnly ? t('g.endedRecOnly') : t('g.endedBody', { n: lastEnded.segments })}`,
      dst: t('g.longPressNew'), mic: micLabel(),
      dim: { header: MID, src: MID, dst: DIM, mic: DIM },
    }
  }
  const head = st === 'recording' ? `${t('g.rec')} ${mmss(recorder.elapsedMs())}`
    : st === 'paused' ? `${t('g.paused')} ${mmss(recorder.elapsedMs())}${notice ? '' : '  ' + t('g.holdResume')}`
    : t('g.idle')
  const s: Screen = {
    header: [head, notice, batteryTag()].filter(Boolean).join('   '),
    src: '', dst: '', mic: micLabel(),
    dim: { header: st === 'recording' && !notice && !lowBattery() ? DIM : MID, src: MID, dst: BRIGHT, mic: DIM },
  }
  // 暂停：留在屏幕上的字全部降到最暗 —— 一眼看得出是停住的，又还能回头读（和 hear 0.2.0 同一做法）
  if (st === 'paused') { s.dim.src = DIM; s.dim.dst = DIM }
  if (st !== 'idle' && recOnly()) {
    // 只录音：没有字幕可显示，说一声，免得以为字幕坏了
    s.dst = t('g.recOnly')
    s.dim.dst = DIM
    return s
  }
  const rows = compactNow() ? ROWS_COMPACT : ROWS
  if (!settings.target) {
    // 不翻译：原文直接用大块（全屏 6 行／精简 3 行、最亮），上面空着
    s.dst = lastLines(transcript.srcText(), rows.dst)
    return s
  }
  s.dst = lastLines(transcript.dstText(), rows.dst)
  if (showSrc && settings.showSrc) s.src = lastLines(transcript.srcText(), rows.src)
  return s
}

// ── 渲染：只发变了的容器；串行化 ──
const last: Partial<Record<ContentBlock, string>> = {}
const lastDim: Partial<Record<ContentBlock, number>> = {}
let sent = 0
let rendering = false
let dirty = false

async function render() {
  if (rendering) { dirty = true; return }
  rendering = true
  try {
    do {
      dirty = false
      if (mounted && (menuSignature(menuItems()) !== menuSig || compactNow() !== mountedCompact)) { await mount(bridge); continue }
      const s = screen()
      for (const k of CONTENT_BLOCKS) {
        if (last[k] === s[k] && lastDim[k] === s.dim[k]) continue
        last[k] = s[k]
        lastDim[k] = s.dim[k]
        sent++
        await bridge.textContainerUpgrade(new TextContainerUpgrade({
          containerID: C[k].id, containerName: C[k].name, content: blank(s[k]), textColor: s.dim[k],
        }))
      }
    } while (dirty)
  } finally {
    rendering = false
  }
}

let mounted = false
/** 建页；已建过（换语言、菜单变了、全屏／精简换了一套）就整页重建 */
async function mount(b: EvenAppBridge) {
  mountedCompact = compactNow()
  const s = screen()
  // 手势挂在专用的空白容器上（isEventCapture 全页只能有一个）：挂在有字的容器上，一滑字就被固件平移
  const objs = [...CONTENT_BLOCKS.map((k) => container(k, s[k], s.dim[k])), container('capture', '　', DIM, 1)]
  const items = menuItems()
  const page = { containerTotalNum: objs.length, textObject: objs, menuObject: menuOf(items) }
  await mountPage(b, page, !mounted)
  mounted = true
  menuSig = menuSignature(items)
  for (const k of CONTENT_BLOCKS) { last[k] = s[k]; lastDim[k] = s.dim[k] }
}

// ── Soniox 会话 ──
function phoneSoon() {
  if (!phoneTimer) phoneTimer = setTimeout(() => { phoneTimer = null; setTranscript(transcript) }, 300)
}

function openSession() {
  // 只录音的会议全程不连：开始、暂停后继续、冷启动续录、安静后重连都从这里过，拦一处就够
  if (!settings.apiKey || session || recOnly()) return
  const context = buildContext(settings)
  console.log('[soniox] context:', JSON.stringify(context).slice(0, 300))
  session = new SonioxSession({
    apiKey: settings.apiKey, region: settings.region, target: settings.target, hints: parseHints(settings.hints), context,
    // 会议记录：不开端点检测（提前定稿会降低说话人区分，§5.1）；一个字不丢；不扔静音（时间戳要对得上录音）
    endpoint: false,
    lossless: true,
    ref: 'meeting-notes/live',   // Soniox 使用记录里按它分开统计
  }, {
    onResponse: (r, seg, offsetMs) => { transcript.feed(tagSegment(r, seg, offsetMs)); void render(); phoneSoon() },
    text: (k, v) => t('sx.' + k, v),
    // 每次连接的音频零点对应录音里的哪一毫秒（点句子跳转要用）
    clock: () => recorder.elapsedMs(),
    onStatus: (s, detail) => {
      notice = s === 'live' || s === 'idle' ? '' : s === 'error' ? `! ${detail}` : t('g.reconnecting')
      if (s === 'error') setNote(t('note.captionsStopped', { d: detail }), 'warn')
      else if (s === 'live') setNote(t('note.live'))
      else if (s === 'reconnecting') setNote(t('note.reconnecting', { d: detail }), 'warn')
      syncRecUi()
      void render()
    },
  }, segmentBase)
  session.start()
}

/** 关掉 Soniox 会话。返回的 Promise 在服务端把最后一批 token 定稿发回之后才 resolve（最多 4 秒） */
function closeSession(): Promise<void> {
  const s = session
  session = null
  notice = ''
  if (!s) return Promise.resolve()
  segmentBase = s.segment
  return s.stop()
}

// ── 逐字稿存盘（每 5 秒，定稿段变了才写）──
let savedSig = ''
async function persistTranscript() {
  const m = recorder.meeting
  if (!m) return
  const sig = transcript.utterances.map((u) => u.src.length + ':' + u.dst.length).join(',') + '|' + JSON.stringify(transcript.names)
  if (sig === savedSig) return
  savedSig = sig
  try {
    await saveTranscript(store, m.id, transcript.utterances, transcript.names)
    console.log(`[transcript] saved ${transcript.utterances.length} 段`)
  } catch (e) { console.warn('[transcript] 存盘失败:', e) }
}
setInterval(() => { void persistTranscript() }, 5000)

// ── 会议记录 / 导出 / 精修 ──
async function refreshMeetings() {
  try { setMeetings(await store.list(), recorder.meeting?.id ?? null) } catch (e) { console.warn('[store]', e) }
}

async function openDetail(id: string) {
  const m = await store.get(id)
  if (!m) return
  let t: SavedTranscript = { utterances: [], names: {} }
  try { t = await loadTranscript(store, id) } catch (e) { setNote(i18n('note.cannotRead', { e: (e as Error).message }), 'warn') }
  detail = { m, t }
  const photos = await store.photos(id).catch(() => [] as MeetingPhoto[])
  showDetail(m, t.utterances, t.names, labeler(t.names), t.refined ? t.realtime : undefined, photos)
}

/**
 * 导出结果的提示。文件备好了、要用户再点一下（res.tap）：给一个按钮，用户点它的那一下里直接弹分享面板。
 * onFail：最后还是没交出去时改走的退路（记录 → 复制文字），不给就只报失败
 */
function reportExport(res: ShareResult, onFail?: (reason: string) => void) {
  if (!res.ok && res.tap) {
    const tap = res.tap
    toast(t('export.ready'), 'hint', { label: t('export.shareNow'), onClick: () => { void tap().then((r) => reportExport(r, onFail)) } })
    return
  }
  if (!res.ok && onFail && res.reason !== t('export.cancelled')) { onFail(res.reason); return }
  toast(describe(res), res.ok ? 'hint' : 'warn')
}

/**
 * Android（文件交不出去，见 share.ts 的 cannotSaveFiles）：交给伴侣 App 存进 Download/MeetingNotes（storage/companion.ts）。
 * 结果在这里提示完。返回 false＝伴侣 App 没装或没在运行，退路由调用方定（记录改复制文字，音频和照片说明要装它）
 */
async function saveToPhone(file: Blob, name: string): Promise<boolean> {
  const r = await saveViaCompanion(file, name)
  if (r.ok) { toast(r.name ? t('companion.saved', { p: `${r.folder}/${r.name}` }) : t('companion.sent'), 'hint'); return true }
  if (r.missing) return false
  toast(t('export.fail', { e: r.reason }), 'warn')
  return true
}

async function textOf(id: string): Promise<{ m: Meeting; text: string } | null> {
  const m = await store.get(id)
  if (!m) return null
  const t = await loadTranscript(store, id)
  return { m, text: transcriptText(m, t.utterances, labeler(t.names)) }
}

function rename(scope: 'live' | 'detail', speaker: string, name: string) {
  if (scope === 'live') {
    if (name) transcript.names[speaker] = name
    else delete transcript.names[speaker]
    setTranscript(transcript)
    void render()
    void persistTranscript()
    return
  }
  if (!detail) return
  if (name) detail.t.names[speaker] = name
  else delete detail.t.names[speaker]
  const { m, t } = detail
  showDetail(m, t.utterances, t.names, labeler(t.names), t.refined ? t.realtime : undefined)
  void saveTranscript(store, m.id, t.utterances, t.names, { refined: t.refined, realtime: t.realtime })
    .catch((e) => setNote(i18n('note.nameNotSaved', { e: (e as Error).message }), 'warn'))
}

const refining = new Set<string>()

/** targetOverride：记录画面的「翻译」给的语言；不给就用设置里的翻译目标（列表上的「精修」） */
async function refine(id: string, targetOverride?: string) {
  const target = targetOverride ?? settings.target
  const m = await store.get(id)
  if (!m) return
  if (!settings.apiKey) { toast(t('refine.noKey'), 'warn'); return }
  if (refining.has(id)) { toast(t('refine.busy'), 'warn'); return }
  if (m.status !== 'done') { toast(t('refine.notEnded'), 'warn'); return }
  refining.add(id)
  try {
    const file = await buildOgg(store, m)
    const tokens = await transcribeAsync(file, {
      apiKey: settings.apiKey, region: settings.region, target, hints: parseHints(settings.hints),
      context: buildContext(m.ctx ?? settings),
      onProgress: (p) => toast(t('refine.progress', { s: t('stage.' + p.stage) + (p.detail ? ' · ' + p.detail : '') })),
    })
    const tr = new Transcript(target)
    tr.feed({ tokens })
    const old = await loadTranscript(store, id)
    const realtime = old.refined ? old.realtime : old.utterances
    await saveTranscript(store, id, tr.utterances, {}, { refined: true, realtime })
    m.refined = true
    // 这一版文字带不带译文：设置里有翻译目标的「精修」也算翻译过；不带目标再精修一次，译文就没了
    m.translated = !!target
    await store.put(m)
    await refreshMeetings()
    const speakers = new Set(tr.utterances.map((u) => u.speaker)).size
    console.log(`[refine] 完成：${tokens.length} tokens → ${tr.utterances.length} 段，${speakers} 个说话人（实时版 ${old.utterances.length} 段）`)
    toast(t('refine.done', { n: tr.utterances.length, s: speakers }))
    if (detail?.m.id === id) await openDetail(id)
  } catch (e) {
    console.warn('[refine]', e)
    toast(t('refine.fail', { e: (e as Error).message }), 'warn')
  } finally {
    refining.delete(id)
  }
}

// ── 录音控制 ──
/** 顶栏临时说一句（照片已记录……），3 秒后撤掉（期间没被别的提示顶替才撤） */
function flashNotice(msg: string) {
  notice = msg
  void render()
  setTimeout(() => { if (notice === msg) { notice = ''; void render() } }, 3000)
}

/**
 * 会中拍照：缩成 JPEG 存进这场会议，按录音时间点做个标记。**不解析、不发给任何服务**；
 * 会后纪要做起来时再按时间点喂给 AI。白板、幻灯片、文件都是这么记的
 */
async function takePhoto(file: File) {
  const m = recorder.meeting
  if (!m || recorder.state === 'idle') { toast(t('photo.notRecording'), 'warn'); return }
  const atMs = recorder.elapsedMs()
  try {
    const r = await shrinkImage(file, { max: 1280, quality: 0.8, thumbMax: 240, thumbQuality: 0.6 })
    const list = await store.photos(m.id)
    const seq = list.length ? Math.max(...list.map((p) => p.seq)) + 1 : 0
    await store.putPhotoBlob(m.id, seq, r.jpeg)
    list.push({ seq, atMs, bytes: r.jpeg.byteLength, w: r.width, h: r.height, thumb: r.thumb })
    await store.putPhotos(m.id, list)
    m.photoCount = list.length
    await store.put(m)
    livePhotosFor = m.id
    setLivePhotos(m.id, list)
    setTranscript(transcript)
    flashNotice(t('g.photo'))
    console.log(`[photo] #${seq} @${mmss(atMs)} ${Math.round(r.jpeg.byteLength / 1024)} KB ${r.width}x${r.height}`)
  } catch (e) {
    console.error('[photo]', e)
    toast(t('photo.fail', { e: (e as Error).message }), 'warn')
  }
}

/** 读一张照片的正图（回看放大、分享用） */
async function photoFile(meetingId: string, seq: number): Promise<File | null> {
  try {
    const b = await store.getPhotoBlob(meetingId, seq)
    return b ? new File([b as BlobPart], `photo-${seq + 1}.jpg`, { type: 'image/jpeg' }) : null
  } catch (e) { toast(t('photo.readFail', { e: (e as Error).message }), 'warn'); return null }
}

/** 开发期 ?fakephoto=1：开始录音 2 秒后自动拍一张画出来的假照片（模拟器里点不到手机页的文件选择） */
async function fakePhoto() {
  const c = document.createElement('canvas')
  c.width = 1600
  c.height = 1200
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 1600, 1200)
  g.fillStyle = '#000'
  g.font = 'bold 120px sans-serif'
  g.fillText('WHITEBOARD ' + new Date().toLocaleTimeString(), 80, 300)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  if (blob) await takePhoto(new File([blob], 'fake.png', { type: 'image/png' }))
}

async function startRecording(title: string, ctx?: Meeting['ctx']) {
  try {
    if (ai?.scope === 'live') closeAi()
    setAi('live', null)
    transcript.clear()
    setTranscript(transcript)
    lastEnded = null
    segmentBase = 0
    savedSig = ''
    await recorder.start(title, settings.mic, ctx, settings.recordOnly)
    silenceStopped = false
    openSession()
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('fakephoto')) setTimeout(() => void fakePhoto(), 2000)
    setNote(t(recOnly() ? 'note.startRecOnly' : settings.apiKey ? 'note.startKey' : 'note.startNoKey'))
  } catch (e) {
    setNote(t('note.startFail', { e: (e as Error).message }), 'warn')
    setStatus('error', (e as Error).message)
  }
  await refreshMeetings()
}

async function stopRecording() {
  if (ai?.scope === 'live') closeAi()
  const elapsed = recorder.elapsedMs()
  // 先停麦（不再送音频），再等服务端把尾巴定稿发回来，最后把仍未定稿的也收下 —— 否则最后一两句会丢
  const stopped = closeSession()
  if (recorder.state === 'recording') await recorder.pause()
  await stopped
  transcript.flushPending()
  savedSig = ''
  await persistTranscript()
  setTranscript(transcript)
  const segments = transcript.utterances.filter((u) => u.src || u.dst).length
  const m = await recorder.stop()
  if (m) {
    lastEnded = { title: m.title, elapsedMs: elapsed, segments, recordOnly: !!m.recordOnly }
    transcript.clear()
    void render()
    setNote(t('note.saved', { t: m.title, d: mmss(elapsed) }))
  }
  await refreshMeetings()
}

/** 长按：待机 → 开始；录音中 → 暂停；暂停中 → 继续。暂停时关掉 Soniox（按连接时长计费）*/
function longPress() {
  console.log('[longpress]', recorder.state)
  if (recorder.state === 'idle') {
    const { terms, translationTerms, general, text } = settings
    void startRecording('', { terms, translationTerms, general, text })
  } else if (recorder.state === 'recording') { void closeSession(); void recorder.pause() }
  else {
    // 重开麦克风失败（或没有回应）原先没人接，状态停在暂停、什么都不提示，看着就是「长按没反应」（用户反馈）
    void recorder.unpause()
      .then(() => { silenceStopped = false; openSession() })
      .catch((e: Error) => { console.warn('[longpress] 继续失败:', e.message); setNote(t('note.startFail', { e: e.message }), 'warn'); void render() })
  }
}

// ── 输入 ──
let audioFrames = 0
let audioBytes = 0
const PAUSE_MS = 1200
let spokeSinceFinalize = false
setInterval(() => {
  if (!session || recorder.state !== 'recording' || !spokeSinceFinalize) return
  if (Date.now() - recorder.lastVoiceAt >= PAUSE_MS) {
    spokeSinceFinalize = false
    session.finalize()
  }
}, 200)

bridge.onEvenHubEvent((event) => {
  const audio = event.audioEvent
  if (audio) {
    const pcm = toPcm(audio.audioPcm)
    if (pcm) {
      const before = recorder.lastVoiceAt
      recorder.feed(pcm)
      if (recorder.lastVoiceAt !== before) spokeSinceFinalize = true
      session?.sendAudio(pcm)
      audioFrames++
      audioBytes += pcm.byteLength
    }
    return
  }
  const itemID = event.menuItemClickEvent?.itemID
  if (itemID !== undefined) {
    console.log('[menu]', itemID)
    if (itemID === MENU_MIC) {
      // 切完要写回设置，否则第二次切还是同一个方向；手机面板的下拉框也要跟着变
      settings = { ...settings, mic: settings.mic === 'phone' ? 'glasses' : 'phone' }
      void saveSettings(bridge, settings)
      void recorder.switchSource(settings.mic)
      mountUi(settings, handlers); syncRecUi(); setTranscript(transcript); void refreshMeetings()
      void render()
    }
    // 菜单是上一次重建时的那份，点下去时状态可能已经变了（手机上刚点了开始／结束），按当前状态再判一次
    if (itemID === MENU_STOP && recorder.state !== 'idle') void stopRecording()
    if (itemID === MENU_START && recorder.state === 'idle') longPress()
    return
  }
  const types = [eventTypeOf(event.sysEvent), eventTypeOf(event.textEvent)]
  if (types.includes(OsEventTypeList.DOUBLE_CLICK_EVENT)) { void bridge.shutDownPageContainer(1); return }
  if (types.includes(OsEventTypeList.LONG_PRESS_EVENT)) {
    // 戒指很容易误触长按（用户反馈）：戒指的长按只能开始／继续，录音中不暂停。眼镜镜腿上的长按照旧
    // 来源在 sysEvent.eventSource 里；模拟器发的长按不带来源，当作眼镜
    if (event.sysEvent?.eventSource === EventSourceType.TOUCH_EVENT_FROM_RING && recorder.state === 'recording') {
      console.log('[longpress] 戒指长按，录音中不暂停')
      setNote(t('note.ringNoPause'))
      return
    }
    longPress(); return
  }
  // 要点盖在眼镜上的时候：上下滑翻屏，单击关闭
  if (ai && ai.scope === 'live' && recorder.state !== 'idle') {
    if (types.includes(OsEventTypeList.SCROLL_BOTTOM_EVENT)) { pageAi(1); return }
    if (types.includes(OsEventTypeList.SCROLL_TOP_EVENT)) { pageAi(-1); return }
    if (types.includes(OsEventTypeList.CLICK_EVENT)) { closeAi(); return }
  }
  if (types.includes(OsEventTypeList.CLICK_EVENT)) {
    // 填了 AI 的 Key：单击＝抓要点（录音中才有东西可抓）；没填：和原来一样切换原文显示
    if (aiConfig(settings) && recorder.state !== 'idle' && !recOnly()) { runExtract('live', recentExcerpt()); return }
    showSrc = !showSrc
    void render()
  }
})

// ── 启动 ──
/** 存设置并生效（区域已经由 onSave 补好） */
function saveAll(next: Settings) {
  const lang = resolveLang(next.lang)
  applySettings(next)
  void saveSettings(bridge, next).then((ok) => { if (!ok) setStatus('error', t('note.settingsNotSaved')) })
  // 保存之后用（可能是新填的）Key 查一遍模型列表，查到就换掉下拉框并存下来
  void checkModel()
  if (lang !== getLang()) {
    // 换语言：手机界面整个重画，眼镜整页重建（菜单名只能随重建下发）
    setLang(lang)
    mountUi(settings, handlers)
    syncRecUi()
    setTranscript(transcript)
    void refreshMeetings()
    void mount(bridge)
    return
  }
  void render()
}

/** 保存的次数：探区域的那一会儿用户又点了保存，旧的那次就不存了 */
let saveSeq = 0
const handlers: Parameters<typeof mountUi>[1] = {
  onSave: (next) => {
    const seq = ++saveSeq
    // 区域只由这边管（手机页每次从头拼设置，不带它）。Key 没变就沿用；换了 Key（或还没探过）先探它属于哪个区域，
    // 和 Key 一起存下 —— 连接时直接用存好的，不再现探
    if (!next.apiKey || (next.apiKey === settings.apiKey && settings.region !== undefined)) {
      saveAll({ ...next, region: next.apiKey ? settings.region : undefined })
      return
    }
    void detectSonioxRegion(next.apiKey).then((region) => {
      if (seq === saveSeq) saveAll({ ...next, region: region ?? undefined })   // null＝判断不出来：不记，下次启动再探
    })
  },
  onStart: (title, ctx, recordOnly) => {
    settings = { ...settings, ...ctx, recordOnly }
    void saveSettings(bridge, settings)
    void startRecording(title, ctx)
  },
  onPause: () => { if (recorder.state !== 'idle') longPress() },
  onStop: () => { void stopRecording() },
  onExport: (id) => {
    void (async () => {
      const m = await store.get(id)
      if (!m) return
      console.log(`[share] 点击 导出音频 t=${Date.now()}`)
      // Android 版 Even App 里文件交不出去（见 share.ts）：交给伴侣 App 存；它不在就说明要装
      if (cannotSaveFiles()) {
        try {
          const f = await buildOgg(store, m)
          if (!(await saveToPhone(f, f.name))) toast(t('companion.missing'), 'warn')
        } catch (e) { toast(t('export.fail', { e: (e as Error).message }), 'warn') }
        return
      }
      reportExport(await exportAudio(store, m))
    })()
  },
  onDelete: async (id) => {
    try { await store.delete(id) } catch (e) { toast(t('delete.fail', { e: (e as Error).message }), 'warn') }
    await refreshMeetings()
  },
  onRetitle: (id, title) => {
    void (async () => {
      try {
        const m = await store.get(id)
        if (!m) return
        m.title = title
        await store.put(m)
        if (detail?.m.id === id) detail.m.title = title
        await refreshMeetings()
      } catch (e) { toast(t('retitle.fail', { e: (e as Error).message }), 'warn') }
    })()
  },
  onOpen: (id) => { void openDetail(id) },
  onPhoto: (file) => { void takePhoto(file) },
  onPhotoFile: photoFile,
  onSharePhoto: (id, seq) => {
    void photoFile(id, seq).then(async (f) => {
      if (!f) return
      if (cannotSaveFiles()) { if (!(await saveToPhone(f, f.name))) toast(t('companion.missing'), 'warn'); return }
      reportExport(await shareOrDownload(f, f.name))
    })
  },
  onPhotoCaption: (id, seq, caption) => {
    void (async () => {
      const list = await store.photos(id)
      const p = list.find((x) => x.seq === seq)
      if (!p) return
      if (caption) p.caption = caption; else delete p.caption
      await store.putPhotos(id, list)
      if (livePhotosFor === id) { setLivePhotos(id, list); setTranscript(transcript) }
      if (detail?.m.id === id) showDetail(detail.m, detail.t.utterances, detail.t.names, labeler(detail.t.names), detail.t.refined ? detail.t.realtime : undefined, list)
    })()
  },
  onRefine: (id) => { void refine(id) },
  onTranslate: (id, target) => { void refine(id, target) },
  hasKey: () => !!settings.apiKey,
  onPlay: (id) => {
    // 空 id：<audio> 自己报错（多半是这台设备不认 Ogg Opus）
    if (!id) { toast(t('play.unsupported'), 'warn'); return }
    void (async () => {
      try {
        const m = await store.get(id)
        if (!m) { setPlayer(id, null); return }
        setPlayer(id, await buildOgg(store, m))
      } catch (e) {
        setPlayer(id, null)
        toast(t('play.fail', { e: (e as Error).message }), 'warn')
      }
    })()
  },
  onCopyText: (id) => {
    void textOf(id).then(async (r) => {
      if (!r) return
      toast(t((await copyText(r.text)) ? 'copied' : 'copyFail'), 'hint')
    })
  },
  onExportDocx: (id) => {
    console.log(`[share] 点击 导出记录 t=${Date.now()}`)
    // Android：文件交不出去时，改为复制逐字稿文字（见 share.ts）。why＝分享失败时带回来的那句（含诊断）；tail＝接在提示后面的话
    const copyInstead = (why?: string, tail = '') => {
      void textOf(id).then(async (r) => {
        if (!r) return
        const diag = why?.match(/[(][^()]*[)]$/)?.[0] ?? ''
        if (await copyText(r.text)) toast(t('export.copiedInstead') + (diag ? ' ' + diag : '') + (tail ? ' ' + tail : ''), 'hint')
        else toast(t('export.fail', { e: why ?? t('export.android') }), 'warn')
      })
    }
    // 没有分享接口（Android 版 Even App）：交给伴侣 App 存成 html（照片内嵌）；它不在就复制文字，并说明要装它
    if (cannotSaveFiles()) {
      void (async () => {
        const m = await store.get(id)
        if (!m) return
        try {
          const tr = await loadTranscript(store, id)
          const photos = await photosWithBytes(store, m)
          const html = buildHtml(m, tr.utterances, labeler(tr.names), photos)
          if (!(await saveToPhone(new Blob([html]), safeName(m, 'html')))) copyInstead(undefined, t('companion.missing'))
        } catch (e) { toast(t('export.fail', { e: (e as Error).message }), 'warn') }
      })()
      return
    }
    void (async () => {
      const m = await store.get(id)
      if (!m) return
      try {
        const tr = await loadTranscript(store, id)
        const photos = await photosWithBytes(store, m)
        const label = labeler(tr.names)
        // Android 的分享面板不收 docx，给 html（照片内嵌，浏览器和 Word 都能开）
        if (isAndroid()) reportExport(await shareHtml(safeName(m, 'html'), buildHtml(m, tr.utterances, label, photos), transcriptText(m, tr.utterances, labeler(tr.names))), copyInstead)
        else reportExport(await shareDocx(safeName(m, 'docx'), buildDocx(m, tr.utterances, label, photos)))
      } catch (e) { toast(t('export.fail', { e: (e as Error).message }), 'warn') }
    })()
  },
  onRename: rename,
  // 会议记录页上的「整场抓要点」去掉了：用户觉得导出文字后另行总结更好；而且它的结果框换会议时不清，
  // 一场的要点会显示在另一场里（用户截图）
  onExtract: () => runExtract('live', recentExcerpt()),
  hasAi: () => !!aiConfig(settings),
}
mountUi(settings, handlers)
// 0.4.8 以前存的设置没有区域：补探一次记下来（日区的 Key 以前连不上）
if (settings.apiKey && settings.region === undefined) handlers.onSave({ ...settings })
applySettings(settings)
await mount(bridge)
void checkModel()

await store.cleanupLegacy()
if (!recorder.canPersist) setNote(t('note.noWebCodecs'), 'warn')

// 冷启动续录：上次没正常结束就接着录
try {
  if (await recorder.resumeSaved()) {
    try {
      const t = await loadTranscript(store, recorder.meeting!.id)
      transcript.load(t.utterances, t.names)
      setTranscript(transcript)
    } catch { /* 没有就从空开始 */ }
    openSession()
    notice = t('g.resumed')
    setNote(t('note.resumed'))
    setTimeout(() => { notice = ''; void render() }, 5000)
  }
} catch (e) {
  setNote(t('note.resumeFail', { e: (e as Error).message }), 'warn')
}
await refreshMeetings()

setInterval(() => {
  // 疑似忘记结束：15 分钟无人声提示；20 分钟断开 Soniox（录音继续），再有人声就重连
  if (recorder.state === 'recording' && recorder.lastVoiceAt) {
    const quiet = Date.now() - recorder.lastVoiceAt
    if (quiet > 20 * 60_000 && session && !silenceStopped) {
      void closeSession(); silenceStopped = true
      notice = t('g.silence')
      setNote(t('note.silence'), 'warn')
    } else if (quiet > 15 * 60_000 && !silenceStopped && !notice) {
      notice = t('g.stillMeeting')
    } else if (quiet < 5000 && silenceStopped) {
      silenceStopped = false; notice = ''; openSession()
    }
  }
  syncRecUi(); void render()
}, 1000)
setInterval(() => {
  console.log(`[sent] ${sent} upgrades · audio ${audioFrames} frames / ${(audioBytes / 1024).toFixed(0)} KB · rec ${recorder.state} ${mmss(recorder.elapsedMs())}`)
}, 10000)

// 演示字幕（只在开发期、且没填 Key 时）。只在录音时跑
if (import.meta.env.DEV && !settings.apiKey) {
  runFake(SCRIPT, (res) => {
    transcript.feed(res)
    void render()
    phoneSoon()
  }, {
    paused: () => recorder.state !== 'recording' || !!settings.apiKey || recOnly(),
    onCycle: async () => {
      notice = t('g.demoRestart')
      await render()
      await new Promise((r) => setTimeout(r, 2500))
      transcript.clear()
      notice = ''
      await render()
      setTranscript(transcript)
    },
  })
}

// ── 眼镜电量 ──
watchBattery(bridge, (b) => {
  battery = b
  if (!b) { console.log('[battery] 眼镜没连着'); void render(); return }
  console.log(`[battery] ${b.level}%${b.charging ? ' charging' : ''}`)
  if (b.charging || b.level > 20) batteryWarned = 0
  else if (b.level <= 10 && batteryWarned !== 10) { batteryWarned = 10; toast(t('note.battery', { n: b.level }), 'warn') }
  else if (b.level <= 20 && batteryWarned === 0) { batteryWarned = 20; toast(t('note.battery', { n: b.level }), 'warn') }
  void render()
})
