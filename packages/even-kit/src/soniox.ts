// Soniox 实时会话。按官方 WebSocket API 文档：
//
//   wss://stt-rt.soniox.com/transcribe-websocket
//   连上先发一条 JSON 配置 → 之后音频走二进制帧 → 响应是 JSON {tokens, ...}
//   不发音频时每 20 秒内要发 {"type":"keepalive"}，否则连接会被关
//   结束：发一个空帧，服务端回 {finished:true} 后关连接
//   出错：服务端回 {error_code, error_type, error_message} 然后立刻关连接
//   单次会话上限 300 分钟
//
// 原来 hear 和 meeting-notes 各一份、已经分叉 200 行。合成一份之后两边的差别全在 SessionConfig 里：
//
//   meeting-notes（会议记录，一个字不能丢，时间戳要对得上录音）
//     endpoint: false, lossless: true, catchUp: false, clock 给出录音位置
//   hear「准」            endpoint: false, lossless: true, catchUp: true
//   hear「快」            endpoint: true,  lossless: false（网络慢就丢音频、落后太久就重连）
//
// 一个会话对象里可能开好几条连接（断线、300 分钟换段），每条是一个 segment。
// **新连接的说话人编号从 1 重新开始**，所以 token 的 speaker 要带上段号再交给组装器（tagSegment）。
//
// 这个文件不依赖任何工程的 i18n：报错文案由调用方的 ev.text(key) 给（key 见 SessionErrorKey）。
import { rms } from './pcm.ts'

export type SonioxToken = {
  text: string
  is_final: boolean
  start_ms?: number
  end_ms?: number
  confidence?: number
  speaker?: string
  translation_status?: 'none' | 'original' | 'translation'
  language?: string
  source_language?: string
}

export type SonioxResponse = {
  tokens: SonioxToken[]
  final_audio_proc_ms?: number
  total_audio_proc_ms?: number
  finished?: boolean
  error_code?: number
  error_type?: string
  error_message?: string
}

// ── 区域 ──
// Soniox 按项目分区域（美国／欧盟／日本／印度），**Key 只在自己区域的域名上认**，在别的区域一律 401「Incorrect API key」
// （2026-11-10 用美国区和日区的 Key 实测四个方向，REST 和两个 WebSocket 都一样）。
// Key 本身看不出区域（都是 snx_proj_ 开头，后面是二进制），文档也没有查询接口，所以拿 Key 去四个区域各问一次
// GET /v1/models（四个 api 域名的 CORS 都是 *），认这个 Key 的那个就是。
// 从日本连日区：识别连上 41 ms（美国区 542 ms），合成出第一个音 274 ms（美国区 1100 ms）。
// 探一次 0.02–0.7 秒，所以只在保存 Key 时探（detectSonioxRegion），结果存进各工程的设置，连接时直接用。

/** '' 是美国区（不带区域前缀的老域名） */
export type SonioxRegion = '' | 'eu' | 'jp' | 'in'
const REGIONS: SonioxRegion[] = ['', 'jp', 'eu', 'in']

/**
 * 每个区域的地址：REST、实时识别、实时合成，一种一张表。
 * **必须逐个写成完整的字面量，不能用模板字符串拼。**hub 审核会扫产物里的 URL 去对 app.json 的 network.whitelist，
 * 拼出来的地址压缩后在产物里是 wss://${t( 这种样子，被当成白名单外的 URL 拒审（hear 0.5.5 / meeting-notes 0.4.9 实测）。
 * **分三张表也是为了审核**：没用到的那张整块被摇掉，不进产物 —— meeting-notes 不用合成，产物里出现 tts-rt 的地址也会被拒。
 * 加区域时这里和用到它的工程的 app.json whitelist 一起改
 */
const API_URLS: Record<SonioxRegion, string> = {
  '': 'https://api.soniox.com/v1',
  eu: 'https://api.eu.soniox.com/v1',
  jp: 'https://api.jp.soniox.com/v1',
  in: 'https://api.in.soniox.com/v1',
}
const STT_URLS: Record<SonioxRegion, string> = {
  '': 'wss://stt-rt.soniox.com/transcribe-websocket',
  eu: 'wss://stt-rt.eu.soniox.com/transcribe-websocket',
  jp: 'wss://stt-rt.jp.soniox.com/transcribe-websocket',
  in: 'wss://stt-rt.in.soniox.com/transcribe-websocket',
}
const TTS_URLS: Record<SonioxRegion, string> = {
  '': 'wss://tts-rt.soniox.com/tts-websocket',
  eu: 'wss://tts-rt.eu.soniox.com/tts-websocket',
  jp: 'wss://tts-rt.jp.soniox.com/tts-websocket',
  in: 'wss://tts-rt.in.soniox.com/tts-websocket',
}
/** 这个区域的 REST 地址（到 /v1） */
export const sonioxApiUrl = (region: SonioxRegion): string => API_URLS[region] ?? API_URLS['']
/** 这个区域的实时识别 WebSocket */
export const sonioxSttUrl = (region: SonioxRegion): string => STT_URLS[region] ?? STT_URLS['']
/** 这个区域的实时合成 WebSocket */
export const sonioxTtsUrl = (region: SonioxRegion): string => TTS_URLS[region] ?? TTS_URLS['']

/**
 * 这个 Key 属于哪个区域。四个区域同时问，200（或 403：认得 Key、只是没这个权限）就是它。
 * 全部 401 说明 Key 本身不对，返回 ''（按美国区连，连上之后照常报「Key 不对」）；
 * 网络不通、超时之类判断不出来的返回 null（调用方别记下来，下次再探）。
 * **保存 Key 的时候调一次，结果和 Key 一起存进设置**（SessionConfig.region），连接时直接用、不再现探
 */
export async function detectSonioxRegion(apiKey: string): Promise<SonioxRegion | null> {
  if (!apiKey) return ''
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 8000)
  const t0 = Date.now()
  try {
    return await new Promise<SonioxRegion | null>((resolve) => {
      let left = REGIONS.length
      let rejected = 0
      let found = false
      for (const r of REGIONS) {
        fetch(sonioxApiUrl(r) + '/models', { headers: { Authorization: `Bearer ${apiKey}` }, signal: ctl.signal })
          .then((res) => {
            if (res.status === 200 || res.status === 403) {
              found = true
              console.log(`[soniox] Key 属于 ${r || 'us'} 区（${Date.now() - t0} ms）`)
              resolve(r)
            } else if (res.status === 401) rejected++
          })
          .catch(() => { /* 连不上、被取消：算判断不出来 */ })
          .finally(() => {
            // 找到之后剩下的请求会被取消，走到这里时不能再当成「判断不出」
            if (--left > 0 || found) return
            if (rejected === REGIONS.length) console.warn('[soniox] 四个区域都不认这个 Key')
            else console.warn('[soniox] 判断不出 Key 的区域，先按美国区连')
            resolve(rejected === REGIONS.length ? '' : null)
          })
      }
    })
  } finally {
    clearTimeout(timer)
    ctl.abort()   // 已经有结果了：剩下几个区域的请求不用等
  }
}

export type SessionConfig = {
  apiKey: string
  /** Key 所在区域（保存 Key 时 detectSonioxRegion 探好存下的）；没探过按美国区 */
  region?: SonioxRegion
  /** 翻译目标语言；空串不翻译 */
  target: string
  /** language_hints；空数组则不发，全靠自动识别 */
  hints: string[]
  /** language_hints_strict（更强地偏向 hints，不是硬限定）；hints 为空时不发 */
  strict?: boolean
  /** 已组好的 context 对象；空对象则不发 */
  context: Record<string, unknown>
  /**
   * 端点检测。开：一句话一停顿就定稿（最晚 1.5 秒，官方低延迟配置），字幕、译文、朗读都早出，长句切得碎；
   * 关：调用方要在停顿后自己调 finalize()。和说话人区分一起开会降低区分准确率（官方说明）
   */
  endpoint: boolean
  /**
   * 一个字不丢：网络慢时把声音攒着补发（没连上时最多攒 60 秒），不丢、也不因为落后而重连。
   * 代价是网络差时会越落越后。不开的话：没连上只留最后 3 秒，连着但塞不进去就直接丢，一直塞不进去或落后太久就重连
   */
  lossless?: boolean
  /**
   * 落后时先扔没人说话的间隙追进度（只在 lossless 下有意义）：字一个不少，延迟能追回来。
   * **会改变音频时间轴**，所以要对齐录音（给了 clock）的场合不能开
   */
  catchUp?: boolean
  /**
   * 心跳：每 5 秒发一个 ping，5 秒内没回 pong（而且上行也没在动）就判定连接已经死了，马上重连。
   * 移动网络常见的是「无声无息地断」：收不到 close，写入还照样成功，不开它要等系统的网络超时（几十秒）才发现，
   * 这期间字幕停住不动。lossless 下会把最后一次 pong 确认之后发出去的音频重新排进积压，换上新连接补发（字不丢）
   */
  heartbeat?: boolean
  /**
   * client_reference_id：Soniox 控制台的使用记录（Usage logs）按它分开统计用量和费用。
   * 写「工程/用途」（如 hear/captions），不放任何个人信息；最长 256 字
   */
  ref?: string
}

export type SessionStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error'

/** 报错文案的键。调用方按自己的 i18n 表翻成字：hear／meeting-notes 都是 t('sx.' + key, vars) */
export type SessionErrorKey =
  | 'badKey' | 'noPermission' | 'budget' | 'invalid' | 'maxDuration' | 'tempKey' | 'limit'
  | 'other' | 'network' | 'connectFail' | 'closed'

export type SessionEvents = {
  /**
   * @param segment 这条连接的段号
   * @param offsetMs 这次连接的第一帧音频在 clock 时间轴上的位置。token 的 start_ms 是相对连接的，加上它才是绝对位置。
   *                 没给 clock 就恒为 0
   */
  onResponse: (r: SonioxResponse, segment: number, offsetMs: number) => void
  onStatus: (s: SessionStatus, detail: string) => void
  /** 网络慢到开始丢音频了（true）／又发得出去了（false）。只在变化时调。lossless 下不会触发 */
  onNet?: (slow: boolean) => void
  /** 外部时间轴（比如录音已经录到多少毫秒）。给了它 offsetMs 才有意义 */
  clock?: () => number
  /** 报错文案 */
  text: (key: SessionErrorKey, vars?: Record<string, string | number>) => string
}

/** 16 kHz s16le 单声道：每毫秒 32 字节 */
const BYTES_PER_MS = 32

// ── 实时字幕要的是「跟得上」，不是「一个字不少」（hear 的教训）──
// 真机诊断读数（hear 0.1.4，蜂窝网络）：压着 86 秒音频没发出去、识别落后 34 秒。每卡一次就永久落后一截，
// 只有退出重进才清得掉 —— 这就是「用几分钟后延迟越来越高」。所以不开 lossless 时三处都改成丢。
// 但会议记录（meeting-notes）和 hear 的「准」要的是一个字不丢，攒着补发。两种取向都对，各自选。
/**
 * 不开 lossless 时没连上只留最后这么多音频（3 秒）：要装得下调用方在「等声音」期间攒的 preroll（也是 3 秒），
 * 触发连接的那个字才不会缺。连上之后落后这 3 秒很快追平（识别比实时快），够不着 LAG_RESET_MS 那条线
 */
const BACKLOG_BYTES = 32000 * 3
/** lossless：没连上时攒这么多（60 秒），再多只能丢最早的 */
const BACKLOG_BYTES_LOSSLESS = 32000 * 60
/** WebSocket 里压着没发出去的音频超过这么多（3 秒）就不再往里塞，新来的直接丢（非 lossless） */
const MAX_BUFFERED = 32000 * 3
/** 一直塞不进去这么久：这条连接算是死了，扔掉重连（重连不补发）（非 lossless） */
const STALL_MS = 6000
/** 识别落后超过这么多，并且持续 LAG_HOLD_MS：重开一条连接从现在听起，等于替用户「退出重进」（非 lossless） */
const LAG_RESET_MS = 6000
const LAG_HOLD_MS = 4000
/** 一条连接至少活这么久才允许因为落后而重开，免得网络差的时候来回重连 */
const MIN_SESSION_MS = 15_000
/**
 * catchUp 落后时先扔静音：帧的 RMS 低于这个数算没人说话（人声实测 1200 起，底噪一两百）。
 * 落后的判据：WebSocket 里压着超过 1 秒，或者识别落后超过 2 秒。扔的是间隙，字一个不少，延迟能追回来
 */
const SILENCE_RMS = 300
const CATCHUP_BUFFERED = 32000 * 1
const CATCHUP_LAG_MS = 2000

/** 丢了多少、重开了几次（诊断读数用；跨会话累计，整个页面生命周期内不清零） */
export const stats = { droppedMs: 0, resets: 0, /** catchUp 扔掉的静音（不算丢字） */ silenceMs: 0, /** 心跳判定连接已死、重连的次数 */ lost: 0 }
/**
 * 心跳（官方 docs: stt/rt/connection-keepalive#ping）：每「空闲超时的四分之一」发一次 ping（默认 20 秒 → 5 秒），
 * pong 比这还慢就算断了
 */
const PING_MS = 5000
const PONG_WAIT_MS = 5000
const KEEPALIVE_MS = 10_000
/** 单会话上限 300 分钟，提前一点主动换段 */
const SEGMENT_MAX_MS = 290 * 60_000

/** 按 error_type 决定怎么处理（官方 Errors 参考） */
function classify(errorType: string | undefined, code: number | undefined): { retry: boolean; key: SessionErrorKey } {
  switch (errorType) {
    case 'unauthenticated': return { retry: false, key: 'badKey' }
    case 'permission_denied': return { retry: false, key: 'noPermission' }
    case 'organization_balance_exhausted':
    case 'organization_monthly_budget_exhausted':
    case 'project_monthly_budget_exhausted': return { retry: false, key: 'budget' }
    case 'invalid_request': return { retry: false, key: 'invalid' }
    case 'max_duration_reached': return { retry: true, key: 'maxDuration' }
    case 'temp_api_key_session_expired': return { retry: false, key: 'tempKey' }
    case 'limit_exceeded': return { retry: true, key: 'limit' }
    default: return { retry: true, key: code === undefined && !errorType ? 'network' : 'other' }
  }
}

/**
 * Key 跟着连接走（WebSocket 的协议列表），不放在第一条消息里 —— 放消息里的老办法 Soniox 已宣布弃用，将来会直接拒绝。
 * 浏览器的 WebSocket 设不了请求头，所以走协议列表：['soniox-api-key', key]。
 * 协议列表里的每一项只能是一小类字符；Key 里有别的字符（老格式的临时 Key 带冒号）时 new WebSocket 会直接抛错，
 * 那种 Key 就还按老办法发
 */
const keyInProtocols = (key: string): boolean => /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)

export class SonioxSession {
  status: SessionStatus = 'idle'
  segment = 0

  private cfg: SessionConfig
  private ev: SessionEvents
  private ws: WebSocket | null = null
  private wantOpen = false
  private backlog: Uint8Array[] = []
  private backlogBytes = 0
  /** 积压的第一帧在 clock 时间轴上的位置（没有积压时 null） */
  private backlogStartMs: number | null = null
  private lastSentAt = 0
  /** 这条连接上已经交给 WebSocket 的音频字节数（含补发的积压） */
  private sentBytes = 0
  /**
   * 识别落后多少毫秒：已经发出去的音频时长 − 服务端说它处理到的位置（total_audio_proc_ms）。
   * 只在有 token 的响应上更新 —— 没人说话时服务端报的进度靠不靠得住没验过。连上之前是 null
   */
  lagMs: number | null = null
  /** 还压在 WebSocket 里没发到网上的字节数。一直涨＝上行网络跟不上 */
  get buffered(): number { return this.ws?.bufferedAmount ?? 0 }
  /** 这条连接是什么时候连上的 */
  private openedAt = 0
  /** 从什么时候起一直塞不进去（0＝现在塞得进） */
  private chokedSince = 0
  /** 从什么时候起识别一直落后太多（0＝现在不落后） */
  private lagSince = 0
  /** 正在因为网络慢而丢音频 */
  private slow = false
  private setSlow(v: boolean) {
    if (this.slow === v) return
    this.slow = v
    this.ev.onNet?.(v)
  }
  private keepalive: ReturnType<typeof setInterval> | null = null
  // ── 心跳（cfg.heartbeat）──
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private pingId = 0
  /** 等着 pong 的那个 ping 是什么时候发的（0＝没有在等的） */
  private pingAt = 0
  private lastPingAt = 0
  /** 发 ping 那一刻 unconfirmed 有几块：pong 回来就说明这几块服务端都收到了 */
  private pingMark = 0
  /** 上一拍时「已经离开 WebSocket 的字节数」：涨了＝上行在动，只是慢 */
  private lastDrained = 0
  /** lossless 下发出去、还没被 pong 确认收到的音频（连接死了就把它们重新排进积压） */
  private unconfirmed: { pcm: Uint8Array; clockMs: number }[] = []
  private segmentTimer: ReturnType<typeof setTimeout> | null = null
  private retryDelay = 1000
  private retryTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * @param startSegment 段号起点。暂停/继续会新建会话对象，段号必须接着上一个对象数下去，
   * 否则两个会话里的 speaker "1" 会被组装器当成同一个人
   */
  constructor(cfg: SessionConfig, ev: SessionEvents, startSegment = 0) {
    this.cfg = cfg
    this.ev = ev
    this.segment = startSegment
  }

  /** 开始（或断线后重开）一个会话 */
  start(): void {
    this.wantOpen = true
    this.openSocket()
  }

  private setStatus(s: SessionStatus, detail = '') {
    this.status = s
    console.log(`[soniox] ${s}${detail ? ' · ' + detail : ''} (segment ${this.segment})`)
    this.ev.onStatus(s, detail)
  }

  private now(): number { return this.ev.clock?.() ?? 0 }

  private openSocket(): void {
    if (!this.wantOpen || this.ws) return
    this.setStatus(this.segment === 0 ? 'connecting' : 'reconnecting')
    const url = sonioxSttUrl(this.cfg.region ?? '')
    let ws: WebSocket
    try { ws = keyInProtocols(this.cfg.apiKey) ? new WebSocket(url, ['soniox-api-key', this.cfg.apiKey]) : new WebSocket(url) } catch (e) {
      this.scheduleRetry(this.ev.text('connectFail', { e: (e as Error).message }))
      return
    }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    const seg = ++this.segment
    // 这次连接的音频零点在 clock 时间轴上的位置：有积压就是积压第一帧的位置，否则是连上那一刻
    let offsetMs = 0

    ws.onopen = () => {
      ws.send(JSON.stringify(this.configJson()))
      this.retryDelay = 1000
      this.setStatus('live')
      offsetMs = this.backlog.length && this.backlogStartMs !== null ? this.backlogStartMs : this.now()
      this.backlogStartMs = null
      this.sentBytes = 0
      this.lagMs = null
      this.openedAt = Date.now()
      this.chokedSince = 0
      this.lagSince = 0
      this.setSlow(false)
      // 断线期间攒下的先补发
      const track = this.cfg.heartbeat && this.cfg.lossless
      let clockMs = offsetMs
      for (const b of this.backlog) {
        ws.send(b)
        this.sentBytes += b.byteLength
        clockMs += b.byteLength / BYTES_PER_MS
        if (track) this.unconfirmed.push({ pcm: b, clockMs })
      }
      this.backlog = []
      this.backlogBytes = 0
      this.lastSentAt = Date.now()
      this.keepalive = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN && Date.now() - this.lastSentAt > KEEPALIVE_MS) {
          ws.send(JSON.stringify({ type: 'keepalive' }))
          this.lastSentAt = Date.now()
        }
      }, KEEPALIVE_MS / 2)
      if (this.cfg.heartbeat) {
        this.lastPingAt = Date.now()
        this.lastDrained = 0
        this.heartbeat = setInterval(() => this.beat(ws), 1000)
      }
      this.segmentTimer = setTimeout(() => { console.log('[soniox] 接近 300 分钟，换段'); this.rotate() }, SEGMENT_MAX_MS)
    }

    ws.onmessage = (m) => {
      if (typeof m.data !== 'string') return
      let r: SonioxResponse
      try { r = JSON.parse(m.data) } catch { return }
      const pong = r as unknown as { type?: string; id?: number }
      if (pong.type === 'pong') {
        if (pong.id === this.pingId && this.pingAt) {
          this.pingAt = 0
          this.unconfirmed.splice(0, this.pingMark)
          this.pingMark = 0
        }
        return
      }
      if (r.error_code !== undefined || r.error_type) {
        const c = classify(r.error_type, r.error_code)
        const text = c.key === 'other'
          ? this.ev.text('other', { e: r.error_type ?? r.error_code ?? this.ev.text('network') })
          : this.ev.text(c.key)
        console.warn('[soniox] error:', r.error_type, r.error_message)
        if (c.retry) this.scheduleRetry(text)
        else { this.wantOpen = false; this.setStatus('error', text) }
        return
      }
      if (r.tokens?.length && typeof r.total_audio_proc_ms === 'number') {
        this.lagMs = this.sentBytes / BYTES_PER_MS - r.total_audio_proc_ms
        // 落后太多且一直没追上：这条连接上的字幕已经不是「现在」的了，重开（lossless 不重开，攒着慢慢追）
        const now = Date.now()
        if (this.lagMs <= LAG_RESET_MS || this.cfg.lossless) this.lagSince = 0
        else if (!this.lagSince) this.lagSince = now
        else if (now - this.lagSince > LAG_HOLD_MS && now - this.openedAt > MIN_SESSION_MS) {
          const lag = (this.lagMs / 1000).toFixed(1)
          this.ev.onResponse(r, seg, offsetMs)
          this.restart(`识别落后 ${lag} 秒`)
          return
        }
      }
      if (r.tokens?.length) this.ev.onResponse(r, seg, offsetMs)
      if (r.finished) console.log('[soniox] finished, segment', seg)
    }

    ws.onerror = () => { /* 紧跟着的 onclose 处理 */ }
    ws.onclose = (e) => {
      this.cleanupSocket()
      if (!this.wantOpen) { this.setStatus('idle'); return }
      this.scheduleRetry(this.ev.text('closed', { c: e.code }))
    }
  }

  private configJson() {
    const context = this.cfg.context
    return {
      ...(keyInProtocols(this.cfg.apiKey) ? {} : { api_key: this.cfg.apiKey }),
      model: 'stt-rt-v6',
      ...(this.cfg.ref ? { client_reference_id: this.cfg.ref } : {}),
      audio_format: 'pcm_s16le',
      sample_rate: 16000,
      num_channels: 1,
      // 只提示 ja 时，中文会被硬听成日语（真 Key 实测）。会出现的语言都提示上，靠语言识别切换
      ...(this.cfg.hints.length ? { language_hints: this.cfg.hints } : {}),
      ...(this.cfg.hints.length && this.cfg.strict ? { language_hints_strict: true } : {}),
      // 按人换行要靠它。和端点检测一起开会降低区分准确率（官方说明），字幕场景换行错一两次无妨
      enable_speaker_diarization: true,
      enable_language_identification: true,
      enable_endpoint_detection: this.cfg.endpoint,
      // 开端点检测时用官方给语音助手场景的低延迟配置（docs: endpoint-detection → Recommended configuration for lower latency）：
      // 停顿更早判定为句尾、最晚 1.5 秒必定稿。代价是长句切得碎一点 —— 对朗读反而合适，分段念更跟得上
      ...(this.cfg.endpoint ? { endpoint_latency_adjustment_level: 2, endpoint_sensitivity: 0.3, max_endpoint_delay_ms: 1500 } : {}),
      ...(this.cfg.target ? { translation: { type: 'one_way', target_language: this.cfg.target } } : {}),
      ...(Object.keys(context).length ? { context } : {}),
    }
  }

  /**
   * 心跳的一拍（每秒）。pong 超时了还要看上行动没动：lossless 下网络慢时 WebSocket 里压着几十秒音频，
   * ping 排在它们后面，pong 晚到是正常的 —— 那是「慢」不是「断」，断了重连反而把进度扔掉。
   * 「动没动」看已经离开 WebSocket 的字节数（交出去的 − 还压着的）有没有涨
   */
  private beat(ws: WebSocket) {
    if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
    const now = Date.now()
    const drained = this.sentBytes - ws.bufferedAmount
    const moving = ws.bufferedAmount > 0 && drained > this.lastDrained
    this.lastDrained = drained
    if (this.pingAt && now - this.pingAt > PONG_WAIT_MS) {
      if (moving) return
      this.lost(ws, now - this.pingAt)
      return
    }
    if (this.pingAt || now - this.lastPingAt < PING_MS) return
    this.pingAt = this.lastPingAt = now
    this.pingMark = this.unconfirmed.length
    ws.send(JSON.stringify({ type: 'ping', id: ++this.pingId }))
    this.lastSentAt = now
  }

  /** 心跳判定连接已死：扔掉它（不用 1000 关），lossless 下把没确认的音频排回积压，马上重连 */
  private lost(ws: WebSocket, waitedMs: number) {
    console.warn(`[soniox] ${(waitedMs / 1000).toFixed(1)} 秒没收到 pong，连接已断，重连`)
    stats.lost++
    const resend = this.cfg.lossless ? this.unconfirmed : []
    this.cleanupSocket()
    try { ws.close(4000) } catch { /* */ }
    if (resend.length) {
      this.backlog = [...resend.map((x) => x.pcm), ...this.backlog]
      this.backlogBytes = this.backlog.reduce((n, b) => n + b.byteLength, 0)
      this.backlogStartMs = Math.max(0, resend[0].clockMs - resend[0].pcm.byteLength / BYTES_PER_MS)
      console.log(`[soniox] 补发没确认的 ${(resend.reduce((n, x) => n + x.pcm.byteLength, 0) / 32000).toFixed(1)} 秒音频`)
    }
    this.retryDelay = 1000
    this.scheduleRetry(this.ev.text('network'))
  }

  private cleanupSocket() {
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null }
    this.pingAt = 0
    this.pingMark = 0
    this.unconfirmed = []
    if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null }
    if (this.segmentTimer) { clearTimeout(this.segmentTimer); this.segmentTimer = null }
    if (this.ws) { this.ws.onclose = null; this.ws.onmessage = null; this.ws = null }
  }

  private scheduleRetry(reason: string) {
    this.cleanupSocket()
    if (!this.wantOpen) return
    this.setStatus('reconnecting', reason)
    if (this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.openSocket()
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, 15_000)
  }

  /** 主动换段（300 分钟上限、切麦克风）：优雅结束当前会话，再开新的 */
  rotate(): void {
    const ws = this.ws
    this.cleanupSocket()
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(''); ws.close() } catch { /* */ }
    }
    this.openSocket()
  }

  /**
   * 扔掉当前连接，马上重开一条。和 rotate() 的区别：不等旧连接把话说完（它要么堵着、要么已经落后了）。
   * 旧连接上还没定稿的半句话就不要了
   */
  private restart(why: string): void {
    console.warn(`[soniox] 重开连接：${why}`)
    stats.resets++
    const ws = this.ws
    this.cleanupSocket()
    try { ws?.close() } catch { /* */ }
    this.backlog = []
    this.backlogBytes = 0
    this.backlogStartMs = null
    this.openSocket()
  }

  /** 音频帧。没连上时积压（lossless 60 秒，否则 3 秒）；连着但网络塞不进去时 lossless 攒着、否则直接丢 */
  sendAudio(pcm: Uint8Array): void {
    if (!this.wantOpen) return
    const ws = this.ws
    if (ws && ws.readyState === WebSocket.OPEN) {
      // catchUp：落后了就先扔静音帧追进度
      if (this.cfg.catchUp && (ws.bufferedAmount > CATCHUP_BUFFERED || (this.lagMs ?? 0) > CATCHUP_LAG_MS) && rms(pcm) < SILENCE_RMS) {
        stats.silenceMs += pcm.byteLength / BYTES_PER_MS
        return
      }
      if (ws.bufferedAmount > MAX_BUFFERED && !this.cfg.lossless) {
        stats.droppedMs += pcm.byteLength / BYTES_PER_MS
        this.setSlow(true)
        const now = Date.now()
        if (!this.chokedSince) this.chokedSince = now
        else if (now - this.chokedSince > STALL_MS) this.restart(`网络 ${STALL_MS / 1000} 秒发不出去`)
        return
      }
      this.chokedSince = 0
      // 压着的降到 1 秒以内才算缓过来：贴着 3 秒那条线来回跳的话，提示会一闪一闪
      if (this.slow && ws.bufferedAmount < MAX_BUFFERED / 3) this.setSlow(false)
      ws.send(pcm)
      this.sentBytes += pcm.byteLength
      this.lastSentAt = Date.now()
      if (this.cfg.heartbeat && this.cfg.lossless) this.unconfirmed.push({ pcm, clockMs: this.now() })
      return
    }
    const cap = this.cfg.lossless ? BACKLOG_BYTES_LOSSLESS : BACKLOG_BYTES
    if (this.cfg.catchUp && this.backlogBytes > cap / 2 && rms(pcm) < SILENCE_RMS) { stats.silenceMs += pcm.byteLength / BYTES_PER_MS; return }
    // 积压的第一帧在时间轴上的位置：调用方是先喂录音再喂这里，所以"现在"已经含这一帧，要减回去
    if (this.backlogStartMs === null) this.backlogStartMs = Math.max(0, this.now() - pcm.byteLength / BYTES_PER_MS)
    this.backlog.push(pcm)
    this.backlogBytes += pcm.byteLength
    while (this.backlogBytes > cap && this.backlog.length) {
      const dropped = this.backlog.shift()!.byteLength
      this.backlogBytes -= dropped
      stats.droppedMs += dropped / BYTES_PER_MS
      this.backlogStartMs += dropped / BYTES_PER_MS   // 丢掉最早的，零点跟着往后挪
    }
  }

  /**
   * 手动定稿：把挂着的 non-final token 全部定稿（官方 "manual finalization"）。
   * 不开端点检测时，一句话说完停顿，最后一段会一直挂着不定稿，译文也跟着不出，
   * 要等下一句的声音把它顶出来（实测）。调用方在检测到停顿后发一次。
   * 文档提醒：定稿前要有足够的音频上下文，否则说话人区分变差 —— 所以只在整句说完的停顿后发。
   */
  finalize(): void {
    const ws = this.ws
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'finalize' }))
      this.lastSentAt = Date.now()
      console.log('[soniox] finalize (停顿)')
    }
  }

  /**
   * 结束：发空帧让服务端定稿并关连接。暂停时也走这条（按连接时长计费）。
   * **要等服务端回 `finished` 再 resolve**：空帧之后服务端还会把挂着的 token 全部定稿发回来，
   * 原先这里发完空帧就把 onmessage 摘掉，最后一两句就这么丢了（用户实测：停止时丢尾巴）。
   * 兜底 4 秒。
   */
  stop(): Promise<void> {
    this.wantOpen = false
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    const ws = this.ws
    if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null }
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null }
    this.pingAt = 0
    this.unconfirmed = []
    if (this.segmentTimer) { clearTimeout(this.segmentTimer); this.segmentTimer = null }
    this.ws = null
    this.backlog = []
    this.backlogBytes = 0
    this.backlogStartMs = null
    this.setStatus('idle')
    if (!ws) return Promise.resolve()
    if (ws.readyState !== WebSocket.OPEN) { try { ws.close() } catch { /* */ } return Promise.resolve() }
    return new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        ws.onmessage = null
        ws.onclose = null
        try { ws.close() } catch { /* */ }
        resolve()
      }
      const timer = setTimeout(() => { console.warn('[soniox] stop: 4 秒没等到 finished'); finish() }, 4000)
      const onMessage = ws.onmessage   // 原来的处理器：继续把定稿 token 交给组装器
      ws.onmessage = (m) => {
        onMessage?.call(ws, m)
        if (typeof m.data === 'string' && m.data.includes('"finished"')) {
          try { if ((JSON.parse(m.data) as SonioxResponse).finished) finish() } catch { /* */ }
        }
      }
      ws.onclose = finish
      try { ws.send('') } catch { finish() }   // 结束标志是**空文本帧**（官方示例 ws.send("")），空二进制帧服务端不认，实测等不到 finished
    })
  }
}

/**
 * 给 token 的 speaker 带上段号（新会话编号会重置），并把 start_ms / end_ms 从"相对这次连接"
 * 换成"相对整段录音"（加上这次连接的零点 offsetMs）—— 记录画面点句子跳转要用
 */
export function tagSegment(r: SonioxResponse, segment: number, offsetMs = 0): SonioxResponse {
  return {
    ...r,
    tokens: r.tokens.map((t: SonioxToken) => ({
      ...t,
      ...(t.speaker !== undefined ? { speaker: `${segment}.${t.speaker}` } : {}),
      ...(t.start_ms !== undefined ? { start_ms: t.start_ms + offsetMs } : {}),
      ...(t.end_ms !== undefined ? { end_ms: t.end_ms + offsetMs } : {}),
    })),
  }
}

/** 设置页里四个文本框的原样内容；哪个没有就不发哪个 */
export type ContextInput = {
  /** context.terms：人名、公司名、产品名等生僻词，逗号（或顿号、换行）分隔 */
  terms?: string
  /** context.translation_terms：固定译法，每行「原文=译文」 */
  translationTerms?: string
  /** context.general：键值对，每行「键=值」（topic、speakers、dialect…） */
  general?: string
  /** context.text：自由文本 */
  text?: string
}

/**
 * 把设置页的文本组成 Soniox 的 context 对象（/stt/concepts/context）。
 * 全空返回 {}，调用方按「空对象不发」处理。四项合计上限约 8000 token（约 1 万字符），超了 Soniox 回 invalid_request
 */
export function buildContext(s: ContextInput): Record<string, unknown> {
  const lines = (v: string) => v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const pairs = (v: string) => lines(v)
    .map((l) => { const i = l.search(/[=＝:：]/); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null })
    .filter((p): p is [string, string] => !!p && !!p[0] && !!p[1])
  const ctx: Record<string, unknown> = {}
  const terms = (s.terms ?? '').split(/[,，、\n]+/).map((t) => t.trim()).filter(Boolean)
  if (terms.length) ctx.terms = terms
  const tt = pairs(s.translationTerms ?? '').map(([source, target]) => ({ source, target }))
  if (tt.length) ctx.translation_terms = tt
  const general = pairs(s.general ?? '').map(([key, value]) => ({ key, value }))
  if (general.length) ctx.general = general
  if ((s.text ?? '').trim()) ctx.text = (s.text ?? '').trim()
  return ctx
}
