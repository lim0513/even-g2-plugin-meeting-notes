// 所有持久化都走 SDK 存储（bridge.setLocalStorage / getLocalStorage）。
//
// 为什么不用 IndexedDB / localStorage：真机实测它们**不跨启动** —— 打包后的页面跑在
// http://127.0.0.1:<端口>，端口每次启动都变，浏览器存储按 origin 划分，重开 app 就全没了
// （0.1.1 实测）。SDK 存储按包名隔离，自检实测 5 MB 写入 70 ms、读回一致。
//
// 大块二进制切成 256 KB 一片、base64 后各存一个键，索引键记片数。
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { kvGet, kvSet, kvDel } from 'even-kit/kv'
import { t } from '../i18n.ts'

const PART = 256 * 1024

const b64 = (u: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const unb64 = (s: string): Uint8Array => {
  const bin = atob(s)
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}

export class SdkStore {
  private bridge: EvenAppBridge
  constructor(bridge: EvenAppBridge) { this.bridge = bridge }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await kvGet(this.bridge, key)
    if (!raw || !raw.trim()) return null
    try { return JSON.parse(raw) as T } catch { return null }
  }

  async putJson(key: string, v: unknown): Promise<void> {
    if (!(await kvSet(this.bridge, key, JSON.stringify(v)))) throw new Error(t('store.writeFail', { k: key }))
  }

  del(key: string): Promise<void> { return kvDel(this.bridge, key) }

  /** 二进制：分片 base64 */
  async putBlob(key: string, data: Uint8Array): Promise<void> {
    const parts = Math.ceil(data.byteLength / PART)
    for (let i = 0; i < parts; i++) {
      const ok = await kvSet(this.bridge, `${key}.${i}`, b64(data.subarray(i * PART, (i + 1) * PART)))
      if (!ok) throw new Error(t('store.writeFail', { k: `${key}.${i}` }))
    }
    await this.putJson(key, { parts, size: data.byteLength })
  }

  async getBlob(key: string): Promise<Uint8Array | null> {
    const idx = await this.getJson<{ parts: number; size: number }>(key)
    if (!idx) return null
    const out = new Uint8Array(idx.size)
    let o = 0
    for (let i = 0; i < idx.parts; i++) {
      const s = await kvGet(this.bridge, `${key}.${i}`)
      if (!s) throw new Error(t('store.missingPart', { k: `${key}.${i}` }))
      const u = unb64(s)
      out.set(u, o)
      o += u.byteLength
    }
    return out.subarray(0, o)
  }

  async delBlob(key: string): Promise<void> {
    const idx = await this.getJson<{ parts: number }>(key)
    if (idx) for (let i = 0; i < idx.parts; i++) await this.del(`${key}.${i}`)
    await this.del(key)
  }
}
