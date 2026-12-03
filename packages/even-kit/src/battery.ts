// 眼镜电量。
//
// SDK 给两条路：`getDeviceInfo()` 主动查（status.batteryLevel 0–100、isCharging），`onDeviceStatusChanged` 被动收推送。
// 两条都走：推送来了就用推送的，另外每隔几分钟主动查一次兜底（推送到底多久来一次没文档，模拟器根本不发）。
// bridge 调用可能永不 resolve（根 CLAUDE.md），所以主动查套超时。
//
// **模拟器不产生设备状态事件、getDeviceInfo 是硬编码的**，这个模块只能真机验。
import type { EvenAppBridge, DeviceStatus } from '@evenrealities/even_hub_sdk'
import { withTimeout } from './kv.ts'

export type Battery = { level: number; charging: boolean }

export type BatteryWatch = {
  /** 最近一次拿到的电量；还没拿到是 null */
  readonly current: Battery | null
  stop: () => void
}

const POLL_MS = 5 * 60_000

/** 没连着眼镜时宿主给的是 connectType 不是 connected、电量 0：那不是「0%」，是「不知道」（真机实测：没戴眼镜打开，顶栏显示 0% 还报低电） */
const connected = (s: DeviceStatus) => (typeof s.isConnected === 'function' ? s.isConnected() : String(s.connectType) === 'connected')

function fromStatus(s: DeviceStatus | null | undefined): Battery | null {
  if (!s || !connected(s) || typeof s.batteryLevel !== 'number' || !isFinite(s.batteryLevel)) return null
  // 真机实测：没戴眼镜时状态还可能报成 connected、电量 0。眼镜真到 0% 早就关机连不上了，所以 0 一律当「不知道」
  if (s.batteryLevel <= 0) return null
  return { level: Math.max(0, Math.min(100, Math.round(s.batteryLevel))), charging: !!s.isCharging }
}

/**
 * 盯着眼镜电量：读数变了就调 onChange；眼镜断开（或还没连上）给 null，调用方把显示清掉。
 * 只盯眼镜，戒指的状态忽略（isGlasses）。
 */
export function watchBattery(bridge: EvenAppBridge, onChange: (b: Battery | null) => void, pollMs = POLL_MS): BatteryWatch {
  let current: Battery | null = null
  let stopped = false
  const take = (b: Battery | null) => {
    if (stopped) return
    if (!b) { if (current) { current = null; onChange(null) } return }
    if (current && current.level === b.level && current.charging === b.charging) return
    current = b
    onChange(b)
  }
  const poll = async () => {
    try {
      const info = await withTimeout(Promise.resolve(bridge.getDeviceInfo()), null)
      if (!info) return
      if (typeof info.isGlasses !== 'function' || info.isGlasses()) take(fromStatus(info.status))
    } catch { /* 查不到就等下一次 */ }
  }
  void poll()
  const timer = setInterval(() => void poll(), pollMs)
  const off = bridge.onDeviceStatusChanged((s) => take(fromStatus(s)))
  return {
    get current() { return current },
    stop: () => { stopped = true; clearInterval(timer); try { off() } catch { /* */ } },
  }
}
