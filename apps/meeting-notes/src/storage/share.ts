// 把文件交出去：系统分享面板优先，不行就下载链接。WAV 和 txt 共用。
//
// 两条路在 Even App 的 WebView 里哪条通，是设计书 §11.3 的待验项。
//
// 实测坑（模拟器 = Tauri + WebView2）：
//   - navigator.share 直接 reject（错误对象是空的），<a download> 点了也没动静 —— PC 上两条都不通
//   - Chromium 系里 share **一次只能有一个在进行**，上一次没结束再调会一直挂着
// 所以：开发期先把文件 POST 给 dev server 写到 exports/（vite.config.ts）；
// 分享进行中再来一次直接走下载，不排队。
import { t } from '../i18n.ts'

export type ShareResult =
  | { ok: true; via: 'share' | 'download' }
  | { ok: true; via: 'dev'; path: string }
  /** tap：文件已备好，但离用户那一下点击太久、系统不让弹分享面板了 —— 让用户再点一次，在点击里直接调它 */
  | { ok: false; reason: string; tap?: () => Promise<ShareResult> }

type Nav = Navigator & { canShare?: (d: ShareData) => boolean }
export const isAndroid = () => /Android/i.test(navigator.userAgent)
// 用的地方都要先写 import.meta.env.DEV &&：守卫藏在函数里的话打包器摇不掉后面那一段（0.4.18 的产物里就带着 /__export 那段）
const devExport = () => !!import.meta.env.VITE_DEV_EXPORT

function canShareFile(file: File): boolean {
  const nav = navigator as Nav
  try { return typeof nav.share === 'function' && !!nav.canShare?.({ files: [file] }) } catch { return false }
}

let shareBusy = false

/**
 * alt：file 这个类型分享面板不收时的替身（Android 上记录的 html → 同内容的 txt）。
 * Chromium 的分享白名单按扩展名卡：文本（txt／html／csv）、pdf、图片、音视频能过，docx、zip 这类不行。而且 **canShare 不查类型**
 * （桌面 Chrome 158 实测：zip、docx 全返回 true），是 share() 当场 NotAllowedError，还把这次点击的时效用掉。
 * 所以 Android（WebView 是 Chromium）上调用方不拿 docx 来，给 html（export.ts 的 shareHtml）。
 */
export async function shareOrDownload(file: File, title: string, alt?: File): Promise<ShareResult> {
  // 开发期写到电脑的口子默认关着（VITE_DEV_EXPORT=1 才开），平时让模拟器走真正的分享路径
  if (import.meta.env.DEV && devExport()) {
    try {
      const r = await fetch(`/__export?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
      if (r.ok) {
        const { path } = (await r.json()) as { path: string }
        // 再让系统浏览器打开它：Tauri 会把外部链接交给默认浏览器，那边能弹正常的下载框
        const link = `${location.origin}/__export/${encodeURIComponent(file.name)}`
        try { window.open(link, '_blank') } catch { /* 打不开就只留路径 */ }
        return { ok: true, via: 'dev', path }
      }
    } catch (e) { console.warn('[share] dev 导出口不可用:', e) }
  }
  const nav = navigator as Nav
  const files = [file, ...(alt ? [alt] : [])].filter(canShareFile)
  // 这串会跟在 Android 的失败提示后面：用户截个图就知道是哪一步不通
  let why = `share=${typeof nav.share}, canShare=${files.length ? 'yes' : 'no'}`
  console.log(`[share] ${why} busy=${shareBusy} file=${file.name} ${file.size}B`)
  if (files.length && !shareBusy) {
    const r = await shareChain(files, title, false)
    if (r.ok || r.tap || r.reason === t('export.cancelled')) return r
    why += `, ${r.reason}`
  } else if (shareBusy) {
    console.warn('[share] 上一次分享还没结束（Promise 没回），这次直接下载')
    why += ', busy'
  }
  // Android 上下载是假的（见 cannotSaveFiles），别走。
  // 连分享接口都没有（Even App 现在的样子）：只说导不出，不带诊断；接口在、却没分享成，才把原因带上
  if (isAndroid()) return { ok: false, reason: typeof nav.share === 'function' ? `${t('export.android')} (${why})` : t('export.android') }
  return download(file)
}

/**
 * 依次试 files。fresh＝这次调用就在用户的点击里（时效肯定够）。
 * share() 立刻 NotAllowedError 有两种成因，从错误上分不出来：点击的时效过了（读存储、拼文件耗掉的），或者这个类型不收。
 *   - 不在点击里：先当成时效，文件留着，让用户再点一下（tap）重试同一个；
 *   - 就在点击里还被拒：那是类型不收，换下一个文件 —— 但这次点击已经被用掉，仍要用户再点一下。
 */
async function shareChain(files: File[], title: string, fresh: boolean): Promise<ShareResult> {
  shareBusy = true
  const t0 = Date.now()
  const file = files[0]
  try {
    console.log(`[share] 调 navigator.share… ${file.name} fresh=${fresh}`)
    await navigator.share({ files: [file], title })
    console.log(`[share] share 成功 ${Date.now() - t0}ms`)
    return { ok: true, via: 'share' }
  } catch (e) {
    const err = e as Error
    console.warn(`[share] share 失败 ${Date.now() - t0}ms: name=${err.name} message=${err.message}`)
    // 用户取消也会抛 AbortError，不算失败
    if (err.name === 'AbortError') return { ok: false, reason: t('export.cancelled') }
    const reason = `${err.name || 'Error'} .${file.name.split('.').pop()}`
    if (err.name === 'NotAllowedError' && Date.now() - t0 < 1000) {
      if (!fresh) return { ok: false, reason, tap: () => shareChain(files, title, true) }
      if (files.length > 1) return { ok: false, reason, tap: () => shareChain(files.slice(1), title, true) }
    }
    return { ok: false, reason }
  } finally {
    shareBusy = false
  }
}

/**
 * Android 版 Even App 里文件交不出去（2026-12-01 用户真机 Galaxy S23 逐项证实）：
 *   - navigator.share 不存在；
 *   - <a download> + Blob 点了不报错、什么都不存（0.4.12 提示「已开始下载」，手机里哪儿都找不到）；
 *   - showSaveFilePicker 接口在，但宿主不让对话框弹出来，立刻 AbortError（0.4.15～0.4.16 试过，「保存」按钮白点一下，0.4.17 去掉）；
 *   - SDK 的 bridge 没有存文件／分享的方法。
 * 剪贴板可用。所以 Android 上别假装下载成功：文件交给伴侣 App 存（companion.ts）；它不在时记录改为复制文字，音频和照片提示去装它。
 */
export function cannotSaveFiles(): boolean {
  if ((import.meta.env.DEV && devExport()) || !isAndroid()) return false
  return !canShareFile(new File(['x'], 'x.txt', { type: 'text/plain' }))
}

export function download(file: File): ShareResult {
  try {
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return { ok: true, via: 'download' }
  } catch (e) {
    return { ok: false, reason: t('export.unavailable', { e: (e as Error).message }) }
  }
}

/** 给界面的一句话 */
export function describe(r: ShareResult): string {
  if (!r.ok) return t('export.fail', { e: r.reason })
  if (r.via === 'dev') return t('export.dev', { p: r.path })
  return t(r.via === 'share' ? 'export.shared' : 'export.download')
}
