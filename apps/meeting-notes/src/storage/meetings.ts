// 会议元数据、逐字稿、音频的存取，全部走 SDK 存储（sdkstore.ts）。
//
// 键：
//   mn.meetings          Meeting[]（索引，按开始时间倒序）
//   mn.tx.<id>           SavedTranscript
//   mn.audio.<id>.<seq>  一段 Opus 裸包（packPackets），seq 从 0 起
//   mn.rec               进行中的会议（冷启动续录用）
//   mn.photos.<id>       MeetingPhoto[]（会中拍的照片：时间点、小图、标注）
//   mn.photo.<id>.<seq>  一张照片的 JPEG（putBlob 分片）
import type { SdkStore } from './sdkstore.ts'
import { packPackets, unpackPackets } from './opus.ts'

export type Meeting = {
  id: string
  title: string
  startedAt: number
  endedAt?: number
  /** 已编码的音频时长（ms），按编码器的样本数算 */
  durationMs: number
  /** 已落盘的音频段数（mn.audio.<id>.0 … seq-1） */
  audioSegments: number
  /** 已落盘的音频字节（Opus 裸包） */
  audioBytes: number
  /** 续录次数 + 1 */
  sessions: number
  status: 'recording' | 'done'
  ctx?: { terms: string; translationTerms: string; general: string; text: string }
  refined?: boolean
  /**
   * 现在的文字记录带译文（最近一次精修／翻译时有翻译目标）。带翻译目标的精修也算翻译过。
   * 只用来决定再点「翻译」时要不要先问一句；这个字段出现之前精修的旧记录没有它，当作没翻译过
   */
  translated?: boolean
  /** 这场是「只录音」开的：全程没连实时字幕。记在会议上而不是看设置 —— 冷启动续录、回看时都要知道 */
  recordOnly?: boolean
  /** 会中拍的照片张数（照片本身在 mn.photos / mn.photo 下） */
  photoCount?: number
}

/**
 * 会中拍的一张照片：只做标记，不解析。atMs 是录音里的位置（和发言的 startMs 同一时间轴），
 * thumb 是小图的 data URL（列表里直接显示，不用读整张），正图在 mn.photo.<id>.<seq>。会后纪要做起来时按 atMs 插进上下文
 */
export type MeetingPhoto = { seq: number; atMs: number; bytes: number; w: number; h: number; thumb: string; caption?: string }

export type RecState = { meetingId: string; source: 'phone' | 'glasses' }

const K_INDEX = 'mn.meetings'
const K_REC = 'mn.rec'

export class Meetings {
  private s: SdkStore
  constructor(store: SdkStore) { this.s = store }

  async list(): Promise<Meeting[]> {
    const l = (await this.s.getJson<Meeting[]>(K_INDEX)) ?? []
    return l.sort((a, b) => b.startedAt - a.startedAt)
  }

  async get(id: string): Promise<Meeting | undefined> {
    return (await this.list()).find((m) => m.id === id)
  }

  /** 新增或整条替换 */
  async put(m: Meeting): Promise<void> {
    const l = (await this.list()).filter((x) => x.id !== m.id)
    l.push(m)
    await this.s.putJson(K_INDEX, l)
  }

  async delete(id: string): Promise<void> {
    const m = await this.get(id)
    if (m) for (let i = 0; i < m.audioSegments; i++) await this.s.delBlob(`mn.audio.${id}.${i}`)
    await this.s.del(`mn.tx.${id}`)
    for (const p of await this.photos(id)) await this.s.delBlob(`mn.photo.${id}.${p.seq}`)
    await this.s.del(`mn.photos.${id}`)
    await this.s.putJson(K_INDEX, (await this.list()).filter((x) => x.id !== id))
  }

  // ── 音频段 ──
  putAudioSegment(id: string, seq: number, packets: Uint8Array[]): Promise<void> {
    return this.s.putBlob(`mn.audio.${id}.${seq}`, packPackets(packets))
  }

  /** 全部段按顺序拼成一串包 */
  async audioPackets(m: Meeting): Promise<Uint8Array[]> {
    const out: Uint8Array[] = []
    for (let i = 0; i < m.audioSegments; i++) {
      const b = await this.s.getBlob(`mn.audio.${m.id}.${i}`)
      if (b) out.push(...unpackPackets(b))
    }
    return out
  }

  // ── 照片 ──
  async photos(id: string): Promise<MeetingPhoto[]> { return (await this.s.getJson<MeetingPhoto[]>(`mn.photos.${id}`)) ?? [] }
  putPhotos(id: string, list: MeetingPhoto[]): Promise<void> { return this.s.putJson(`mn.photos.${id}`, list) }
  putPhotoBlob(id: string, seq: number, jpeg: Uint8Array): Promise<void> { return this.s.putBlob(`mn.photo.${id}.${seq}`, jpeg) }
  getPhotoBlob(id: string, seq: number): Promise<Uint8Array | null> { return this.s.getBlob(`mn.photo.${id}.${seq}`) }

  // ── 逐字稿 ──
  getTranscript<T>(id: string): Promise<T | null> { return this.s.getJson<T>(`mn.tx.${id}`) }
  putTranscript(id: string, t: unknown): Promise<void> { return this.s.putJson(`mn.tx.${id}`, t) }

  // ── 进行中 ──
  getRec(): Promise<RecState | null> { return this.s.getJson<RecState>(K_REC) }
  putRec(r: RecState): Promise<void> { return this.s.putJson(K_REC, r) }
  clearRec(): Promise<void> { return this.s.del(K_REC) }

  /** 旧版本（IndexedDB + 加密）留在 SDK 存储里的键，首次启动清掉 */
  async cleanupLegacy(): Promise<void> {
    for (const k of ['meeting.aeskey.v1', 'meeting.rec.v1']) await this.s.del(k)
  }
}
