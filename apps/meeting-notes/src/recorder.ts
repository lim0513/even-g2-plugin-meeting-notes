// 录音器：开麦 → PCM 实时喂 Opus 编码器 → 每 60 秒把攒下的包落盘一段（SDK 存储）→ 停止时收尾。
//
// 为什么边录边压：真机上浏览器存储不跨启动，只能存 SDK 存储；PCM 115 MB/小时存不起，
// Opus 7 MB/小时可以。编码器从头到尾一直跑，分段只是落盘的批次，包时间戳连续，拼回去无缝。
// app 被杀最多丢最后一段（≤ 60 秒），重开后续录（新会话段）。
//
// 没有 WebCodecs 的设备：不能保存录音，只能出字幕 —— 启动时提示。
import { AudioInputSource, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { rms } from 'even-kit/pcm'
import { OpusLiveEncoder, opusAvailable } from './storage/opus.ts'
import { Meetings, type Meeting } from './storage/meetings.ts'
import { t } from './i18n.ts'

export type RecorderState = 'idle' | 'recording' | 'paused'
/** 旧名字，ui.ts 用 */
export type RecState = RecorderState

const SEGMENT_MS = 60_000
/** 开关麦克风最多等这么久 */
const MIC_TIMEOUT_MS = 8000

const toSource = (s: 'phone' | 'glasses') => (s === 'glasses' ? AudioInputSource.Glasses : AudioInputSource.Phone)

export class Recorder {
  state: RecorderState = 'idle'
  meeting: Meeting | null = null
  lastVoiceAt = 0
  /** 这台设备能不能保存录音 */
  readonly canPersist = opusAvailable()

  private bridge: EvenAppBridge
  private store: Meetings
  private onChange: () => void
  private source: 'phone' | 'glasses' = 'glasses'
  private enc: OpusLiveEncoder | null = null
  private pending: Uint8Array[] = []   // 已取出、还没落盘的包
  private flushing: Promise<void> = Promise.resolve()
  private segTimer: ReturnType<typeof setInterval> | null = null
  /** 本次会话开始前已有的时长（续录时从索引里来） */
  private baseMs = 0

  constructor(bridge: EvenAppBridge, store: Meetings, onChange: () => void) {
    this.bridge = bridge
    this.store = store
    this.onChange = onChange
  }

  elapsedMs(): number { return this.baseMs + (this.enc?.encodedMs() ?? 0) }
  totalBytes(): number { return this.meeting?.audioBytes ?? 0 }

  async start(title: string, source: 'phone' | 'glasses', ctx?: Meeting['ctx'], recordOnly = false): Promise<void> {
    if (this.state !== 'idle') return
    const now = Date.now()
    this.meeting = {
      id: `m${now.toString(36)}`, title: title || defaultTitle(now),
      startedAt: now, durationMs: 0, audioSegments: 0, audioBytes: 0, sessions: 1, status: 'recording', ctx,
      ...(recordOnly ? { recordOnly: true } : {}),
    }
    this.baseMs = 0
    this.source = source
    await this.store.put(this.meeting)
    await this.store.putRec({ meetingId: this.meeting.id, source })
    try { await this.open() } catch (e) {
      // 麦克风打不开：把刚建的会议撤掉。不撤的话 state 还是 idle、meeting 却留着 —— 列表里出现一条
      // 「进行中」，页面不切到会议画面（那是看 state 的），这条记录点不进去也停不掉（真机上遇到过）
      const id = this.meeting.id
      await this.discardEncoder()
      this.meeting = null
      await this.store.delete(id).catch((err) => console.warn('[rec] 撤掉没开成的会议失败:', err))
      await this.store.clearRec().catch(() => {})
      this.onChange()
      throw e
    }
  }

  /** 冷启动：有进行中的会议就接着录。返回是否续上了 */
  async resumeSaved(): Promise<boolean> {
    const rec = await this.store.getRec()
    if (!rec) return false
    const m = await this.store.get(rec.meetingId)
    if (!m || m.status !== 'recording') {
      console.warn('[rec] 进行中标记对应的会议不在或已结束，放弃续录:', rec.meetingId)
      await this.store.clearRec()
      return false
    }
    this.meeting = m
    this.baseMs = m.durationMs
    this.source = rec.source
    m.sessions += 1
    await this.store.put(m)
    try { await this.open() } catch (e) {
      // 续不上（多半是麦克风打不开）：同样不能留成「进行中」。已经录下的部分收成一条普通记录，
      // 进行中标记清掉 —— 不清的话每次启动都会再试一次、再留一条卡住的
      await this.discardEncoder()
      m.sessions -= 1
      m.status = 'done'
      m.endedAt = Date.now()
      this.meeting = null
      this.baseMs = 0
      await this.store.put(m).catch((err) => console.warn('[rec] 收尾续录失败的会议失败:', err))
      await this.store.clearRec().catch(() => {})
      this.onChange()
      throw e
    }
    console.log(`[rec] 续录 ${m.id} 第 ${m.sessions} 段，已有 ${m.audioSegments} 段音频`)
    return true
  }

  /** open() 里先建编码器再开麦；开麦失败时编码器已经在了，关掉别留着 */
  private async discardEncoder(): Promise<void> {
    const enc = this.enc
    this.enc = null
    if (enc) await enc.close().catch(() => {})
  }

  /**
   * 开关麦克风走 bridge 到宿主 App，**有可能一直不返回**（根 CLAUDE.md：SDK 的存储调用实测会这样，同一条 bridge）。
   * 一直不返回的话，暂停后长按继续就「没反应」：状态停在暂停、也不报错（用户反馈）。所以套一个超时：
   * 开麦超时当作失败（抛错，调用方会提示）；关麦超时当作已经关了（接着往下走，免得卡在「录音中」）
   */
  private async mic(on: boolean): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), MIC_TIMEOUT_MS) })
    const call = on ? this.bridge.audioControl(true, toSource(this.source)) : this.bridge.audioControl(false)
    const r = await Promise.race([call, timeout]).finally(() => clearTimeout(timer))
    if (r === 'timeout') { console.warn('[rec] 麦克风' + (on ? '打开' : '关闭') + ' ' + MIC_TIMEOUT_MS / 1000 + ' 秒没有回应'); return !on }
    return !!r
  }

  private async open(): Promise<void> {
    if (this.canPersist && !this.enc) this.enc = await OpusLiveEncoder.create()
    const ok = await this.mic(true)
    if (!ok) throw new Error(t('mic.openFail', { m: t(this.source === 'glasses' ? 'mic.glasses' : 'mic.phone') }))
    this.state = 'recording'
    this.lastVoiceAt = Date.now()
    if (!this.segTimer) this.segTimer = setInterval(() => { void this.flush() }, SEGMENT_MS)
    this.onChange()
  }

  async switchSource(source: 'phone' | 'glasses'): Promise<void> {
    this.source = source
    if (this.state !== 'recording' || !this.meeting) return
    await this.store.putRec({ meetingId: this.meeting.id, source })
    await this.mic(false)
    await this.open()
  }

  feed(pcm: Uint8Array): void {
    if (this.state !== 'recording' || !pcm.byteLength) return
    if (rms(pcm) > 500) this.lastVoiceAt = Date.now()
    this.enc?.feed(pcm)
  }

  /** 把编码器里攒的包落盘成一段。串行化 */
  private flush(): Promise<void> {
    const m = this.meeting
    const enc = this.enc
    if (!m || !enc) return this.flushing
    this.flushing = this.flushing.then(async () => {
      const packets = this.pending.concat(await enc.take())
      this.pending = []
      if (!packets.length) return
      const seq = m.audioSegments
      try {
        await this.store.putAudioSegment(m.id, seq, packets)
      } catch (e) {
        // 落盘失败：包留着，下次一起再试
        this.pending = packets.concat(this.pending)
        console.error('[rec] 落盘失败:', e)
        return
      }
      m.audioSegments = seq + 1
      m.audioBytes += packets.reduce((n, p) => n + p.byteLength, 0)
      m.durationMs = this.baseMs + enc.encodedMs()
      await this.store.put(m)
      this.onChange()
    })
    return this.flushing
  }

  async pause(): Promise<void> {
    if (this.state !== 'recording') return
    await this.mic(false)
    this.state = 'paused'
    this.onChange()
    await this.flush()
  }

  async unpause(): Promise<void> {
    if (this.state !== 'paused') return
    await this.open()
  }

  async stop(): Promise<Meeting | null> {
    if (this.state === 'idle' || !this.meeting) return null
    if (this.state === 'recording') await this.mic(false)
    this.state = 'idle'
    if (this.segTimer) { clearInterval(this.segTimer); this.segTimer = null }
    await this.flush()
    const m = this.meeting
    if (this.enc) {
      // 编码器收尾可能还有最后几个包
      const rest = await this.enc.close()
      if (rest.length) {
        try {
          await this.store.putAudioSegment(m.id, m.audioSegments, rest)
          m.audioSegments += 1
          m.audioBytes += rest.reduce((n, p) => n + p.byteLength, 0)
        } catch (e) { console.error('[rec] 收尾落盘失败:', e) }
      }
      m.durationMs = this.baseMs + this.enc.encodedMs()
      this.enc = null
    }
    m.status = 'done'
    m.endedAt = Date.now()
    await this.store.put(m)
    await this.store.clearRec()
    this.meeting = null
    this.baseMs = 0
    this.onChange()
    return m
  }
}

export function defaultTitle(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t('meeting')} ${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
