// Opus 编码（WebCodecs AudioEncoder）与 Ogg 封装。
//
// 录音时**实时**编码：PCM 帧进来就喂编码器，攒下来的 Opus 包每隔一段落盘一次（recorder.ts）。
// 落盘存的是**裸包**（长度前缀串起来），不是 Ogg 页 —— 这样导出时能把所有段拼成**一条**
// Ogg 流（granule 连续），而不是多个 Ogg 文件首尾相接的"链式 Ogg"，兼容性更好。
//
// 为什么：PCM 16 kHz 一小时 115 MB，Opus 16 kbps 约 7 MB；真机实测 WebCodecs 可用。
// Ogg 封装按 RFC 3533（页、CRC）和 RFC 7845（OpusHead / OpusTags、granule 以 48 kHz 计）。

import { t } from '../i18n.ts'

const FRAME_MS = 20
const BITRATE = 16_000
export const SAMPLE_RATE = 16000

export function opusAvailable(): boolean {
  return typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined'
}

/** 流式编码器：feed(PCM) 随时喂，take() 把攒下的包取走 */
export class OpusLiveEncoder {
  private encoder: AudioEncoder
  private packets: Uint8Array[] = []
  private samples = 0
  private err: Error | null = null
  private carry = new Uint8Array(0)   // 不足一帧的余量

  private constructor(encoder: AudioEncoder) { this.encoder = encoder }

  static async create(): Promise<OpusLiveEncoder> {
    const cfg: AudioEncoderConfig = { codec: 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: 1, bitrate: BITRATE }
    const support = await AudioEncoder.isConfigSupported(cfg)
    if (!support.supported) throw new Error(t('opus.unsupported'))
    let self: OpusLiveEncoder
    const encoder = new AudioEncoder({
      output: (chunk) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); self.packets.push(b) },
      error: (e) => { self.err = e },
    })
    encoder.configure(cfg)
    self = new OpusLiveEncoder(encoder)
    return self
  }

  /** 喂一段 s16le 单声道 PCM。按 20 ms 一帧切，零头留到下一次 */
  feed(pcm: Uint8Array): void {
    if (this.err) return
    const frameBytes = SAMPLE_RATE * FRAME_MS / 1000 * 2
    let buf: Uint8Array
    if (this.carry.byteLength) {
      buf = new Uint8Array(this.carry.byteLength + pcm.byteLength)
      buf.set(this.carry, 0); buf.set(pcm, this.carry.byteLength)
    } else buf = pcm
    let i = 0
    for (; i + frameBytes <= buf.byteLength; i += frameBytes) this.encodeFrame(buf.subarray(i, i + frameBytes))
    this.carry = buf.subarray(i).slice()
  }

  private encodeFrame(frame: Uint8Array): void {
    const n = frame.byteLength >> 1
    const view = new DataView(frame.buffer, frame.byteOffset, n * 2)
    const f32 = new Float32Array(n)
    for (let k = 0; k < n; k++) f32[k] = view.getInt16(k * 2, true) / 32768
    const data = new AudioData({
      format: 'f32', sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: 1,
      timestamp: Math.round(this.samples / SAMPLE_RATE * 1e6), data: f32,
    })
    this.samples += n
    this.encoder.encode(data)
    data.close()
  }

  /**
   * 取走已经编好的包。**平时不 flush**：flush 会让编码器把内部状态清掉，有的实现每次还会多吐一点填充，
   * 每 60 秒来一次的话录音时间轴就比真实时间越走越长（真机实测：点句子跳转越往后越偏）。
   * 没 flush 时最多有一两帧还在编码器里，下一次带走；只在结束时 flush 一次。
   */
  async take(flush = false): Promise<Uint8Array[]> {
    if (this.err) throw this.err
    if (flush) await this.encoder.flush()
    const out = this.packets
    this.packets = []
    return out
  }

  /** 已编码的音频时长（毫秒） */
  encodedMs(): number { return Math.round(this.samples / SAMPLE_RATE * 1000) }

  async close(): Promise<Uint8Array[]> {
    const rest = await this.take(true)
    try { this.encoder.close() } catch { /* */ }
    return rest
  }
}

// ── 裸包序列化：[u16 长度][数据]… ──

export function packPackets(packets: Uint8Array[]): Uint8Array {
  const total = packets.reduce((n, p) => n + 2 + p.byteLength, 0)
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  let o = 0
  for (const p of packets) { dv.setUint16(o, p.byteLength, true); out.set(p, o + 2); o += 2 + p.byteLength }
  return out
}

export function unpackPackets(buf: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = []
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let o = 0
  while (o + 2 <= buf.byteLength) {
    const len = dv.getUint16(o, true)
    out.push(buf.subarray(o + 2, o + 2 + len))
    o += 2 + len
  }
  return out
}

// ── Ogg 封装 ──

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
    t[i] = r >>> 0
  }
  return t
})()

function oggCrc(bytes: Uint8Array): number {
  let crc = 0
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xff]) >>> 0
  return crc >>> 0
}

function page(serial: number, seq: number, granule: number, flags: number, segments: Uint8Array[]): Uint8Array {
  const lacing: number[] = []
  for (const s of segments) {
    let len = s.byteLength
    while (len >= 255) { lacing.push(255); len -= 255 }
    lacing.push(len)
  }
  const body = segments.reduce((n, s) => n + s.byteLength, 0)
  const out = new Uint8Array(27 + lacing.length + body)
  const dv = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53], 0)
  out[4] = 0
  out[5] = flags
  dv.setUint32(6, granule >>> 0, true)
  dv.setUint32(10, Math.floor(granule / 2 ** 32), true)
  dv.setUint32(14, serial, true)
  dv.setUint32(18, seq, true)
  dv.setUint32(22, 0, true)
  out[26] = lacing.length
  out.set(lacing, 27)
  let o = 27 + lacing.length
  for (const s of segments) { out.set(s, o); o += s.byteLength }
  dv.setUint32(22, oggCrc(out), true)
  return out
}

function opusHead(sampleRate: number): Uint8Array {
  const b = new Uint8Array(19)
  const dv = new DataView(b.buffer)
  b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0)
  b[8] = 1; b[9] = 1
  dv.setUint16(10, 312, true)
  dv.setUint32(12, sampleRate, true)
  dv.setInt16(16, 0, true)
  b[18] = 0
  return b
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('meeting-notes')
  const b = new Uint8Array(8 + 4 + vendor.length + 4)
  const dv = new DataView(b.buffer)
  b.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0)
  dv.setUint32(8, vendor.length, true)
  b.set(vendor, 12)
  dv.setUint32(12 + vendor.length, 0, true)
  return b
}

/**
 * 一个 Opus 包解码出来是多少个 48 kHz 采样 —— 从包头的 TOC 字节读（RFC 6716 §3.1），不要假设 20 ms。
 * 编码器实现不同，包长不一定是 20 ms；假设错了 granule 就按比例错，播放器的时间轴和真实时间
 * 越往后差得越多。
 */
export function packetSamples48(p: Uint8Array): number {
  if (!p.byteLength) return 0
  const toc = p[0]
  const config = toc >> 3
  // 每帧时长（单位：48 kHz 采样）
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3]      // SILK 10/20/40/60 ms
    : config < 16 ? [480, 960][config & 1]                            // Hybrid 10/20 ms
    : [120, 240, 480, 960][config & 3]                                // CELT 2.5/5/10/20 ms
  const code = toc & 3
  const frames = code === 0 ? 1 : code === 3 ? (p.byteLength > 1 ? p[1] & 0x3f : 0) : 2
  return frame * frames
}

/** 把一串 Opus 包封成一个 Ogg 文件 */
export function oggFromPackets(packets: Uint8Array[], sampleRate = SAMPLE_RATE): Blob {
  const serial = (Math.random() * 0x7fffffff) >>> 0
  const pages: Uint8Array[] = []
  let seq = 0
  pages.push(page(serial, seq++, 0, 2, [opusHead(sampleRate)]))
  pages.push(page(serial, seq++, 0, 0, [opusTags()]))
  let granule = 0
  const PER_PAGE = 50
  for (let i = 0; i < packets.length; i += PER_PAGE) {
    const group = packets.slice(i, i + PER_PAGE)
    for (const p of group) granule += packetSamples48(p)
    const last = i + PER_PAGE >= packets.length
    pages.push(page(serial, seq++, granule, last ? 4 : 0, group))
  }
  return new Blob(pages as BlobPart[], { type: 'audio/ogg' })
}
