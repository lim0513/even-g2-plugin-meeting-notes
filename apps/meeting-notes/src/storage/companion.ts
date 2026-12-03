// Android：把文件交给伴侣 App「Meeting Notes Saver」，由它存进手机的 Download/MeetingNotes。
//
// 背景：Android 版 Even App 里插件交不出文件（没有分享接口、下载是假的、另存为的对话框不弹，见 share.ts），
// 但插件能请求手机本机 127.0.0.1 上另一个 App 开的 HTTP 服务 —— 0.4.17 借 MacroDroid 在真机上证实过（根 CLAUDE.md）。
// MacroDroid 要用户自己配宏，太重；伴侣 App（android/meeting-notes-saver）装上就能用，协议是我们自己的：
//   GET  /ping              → {"app":"meeting-notes-saver","version":"…","protocol":1}
//   POST /save?name=<文件名>  body＝文件内容 → {"ok":true,"name":"<实际存成的名字>","folder":"Download/MeetingNotes"}
//
// 请求做成「简单请求」（POST、body 是不带类型的 Blob，所以没有 Content-Type 头）：不触发预检。
// 伴侣 App 会回 CORS 头，所以回应读得到 —— 能确认「真的存了」，并拿到实际的文件名（重名时系统会改名）。
//
// 地址写成完整字面量，并且列进 app.json 的 network.whitelist：hub 审核会扫产物里的每个网址（根 CLAUDE.md）。
import { t } from '../i18n.ts'

const PING_URL = 'http://127.0.0.1:47126/ping'
const SAVE_URL = 'http://127.0.0.1:47126/save'

export type CompanionResult =
  | { ok: true; name: string; folder: string }
  /** 发出去了、对方也在，但回应读不到。按设计不会发生，留给没实测过的 WebView：这时文件其实已经存了 */
  | { ok: true; name?: undefined }
  /** missing：伴侣 App 没装，或者没在运行 */
  | { ok: false; missing: true }
  | { ok: false; missing?: false; reason: string }

async function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try { return await run(ctl.signal) } finally { clearTimeout(timer) }
}

/** 把一个文件交给伴侣 App。name 是想要的文件名（要带扩展名） */
export async function saveViaCompanion(file: Blob, name: string): Promise<CompanionResult> {
  const url = new URL(SAVE_URL)
  url.searchParams.set('name', name)
  console.log(`[companion] POST ${name} ${file.size}B`)
  try {
    return await timed(60_000, async (signal) => {
      // 不带类型的 Blob：浏览器不加 Content-Type，属于简单请求
      const r = await fetch(url, { method: 'POST', body: new Blob([file]), signal })
      const j = (await r.json().catch(() => null)) as { ok?: boolean; name?: string; folder?: string; error?: string } | null
      if (r.ok && j?.ok && j.name) return { ok: true, name: j.name, folder: j.folder ?? '' }
      console.warn(`[companion] 被拒: HTTP ${r.status} ${j?.error ?? ''}`)
      return { ok: false, reason: j?.error ? `${j.error} (HTTP ${r.status})` : `HTTP ${r.status}` }
    })
  } catch (e) {
    const err = e as Error
    console.warn(`[companion] 发不出去: name=${err.name} message=${err.message}`)
    if (err.name === 'AbortError') return { ok: false, reason: t('companion.timeout') }
    // 连不上，和「回应被 CORS 挡了」，在这里报的是同一个错。用一个读不到回应也算数的请求再探一次：
    // 有东西答 → 对方在，上面那个 POST 已经送到了（简单请求不看 CORS 就会执行）；没东西答 → 没装或没开
    try {
      await timed(3000, (signal) => fetch(PING_URL, { mode: 'no-cors', signal }))
      return { ok: true }
    } catch {
      return { ok: false, missing: true }
    }
  }
}
