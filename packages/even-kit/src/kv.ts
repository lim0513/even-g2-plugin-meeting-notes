// SDK 键值存储（bridge.setLocalStorage / getLocalStorage）的薄封装。
//
// 它走 bridge 到宿主 App，**可能永不 resolve**（根 CLAUDE.md）。try/catch 对「永远不结束的
// Promise」没有任何作用，界面会停在上一句状态文案上，看着就是死了，且没有报错。
// 所以一律套 8 秒超时，超时按「没存过」处理：索引拿不到就重建，比卡住强。
//
// 两层：
//   - sdkGet / sdkSet     只套超时、只吞异常，不做别的。要自己定策略的工程（joplin-reader 两边都写）用这层
//   - kvGet / kvSet / …   hear、meeting-notes 的策略：正式包只走 SDK 存储；开发期用 WebView 原生
//                          localStorage 兜底（模拟器的 SDK 存储不跨实例保存）
//
// 正式包里**不碰原生 localStorage**：它按 origin 划分，打包后所有插件都是
// http://127.0.0.1:<随机端口>，既不跨启动（真机实测），又可能被别的插件读到。
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

export const SDK_TIMEOUT = 8000

/** 给任何 bridge 调用套超时：到点了就按 fallback 结算 */
export const withTimeout = <T>(p: Promise<T>, fallback: T, ms = SDK_TIMEOUT): Promise<T> =>
  Promise.race([p, new Promise<T>((res) => setTimeout(() => res(fallback), ms))])

/** key 不存在时的行为没文档，实测可能返回空串也可能抛，两种都当「没有」 */
export async function sdkGet(bridge: EvenAppBridge, key: string): Promise<string | null> {
  try {
    const v = await withTimeout(Promise.resolve(bridge.getLocalStorage(key)), null)
    return typeof v === 'string' && v.length ? v : null
  } catch { return null }
}

export async function sdkSet(bridge: EvenAppBridge, key: string, value: string): Promise<boolean> {
  try { return await withTimeout(Promise.resolve(bridge.setLocalStorage(key, value)), false) } catch { return false }
}

export async function kvGet(bridge: EvenAppBridge, key: string): Promise<string | null> {
  const v = await sdkGet(bridge, key)
  if (v !== null) return v
  if (import.meta.env.DEV) {
    try { return window.localStorage.getItem(key) } catch { /* */ }
  }
  return null
}

export async function kvSet(bridge: EvenAppBridge, key: string, value: string): Promise<boolean> {
  if (import.meta.env.DEV) {
    try { window.localStorage.setItem(key, value) } catch { /* */ }
  }
  return sdkSet(bridge, key, value)
}

/** 清掉要送一个空格：空串是 protobuf 默认值，可能根本发不出去 */
export async function kvDel(bridge: EvenAppBridge, key: string): Promise<void> {
  if (import.meta.env.DEV) {
    try { window.localStorage.removeItem(key) } catch { /* */ }
  }
  await kvSet(bridge, key, ' ')
}

/** 读 JSON，形状不对（ok 不通过）当没有。存的是空格（kvDel 之后）也当没有 */
export async function kvGetJson<T>(bridge: EvenAppBridge, key: string, ok: (v: unknown) => v is T): Promise<T | null> {
  const raw = await kvGet(bridge, key)
  if (!raw || !raw.trim()) return null
  try {
    const v: unknown = JSON.parse(raw)
    return ok(v) ? v : null
  } catch { return null }
}
