// 会议记录导成单个 .html：发言 + 会中拍的照片（base64 内嵌）按时间排，和 docx.ts 同一套排法。
//
// 为什么要有它：Android 的分享面板（Chromium）按扩展名放行，docx 不在白名单里，html 在。
// 一个文件带走全部内容，手机浏览器直接能看，Word／Google Docs 也能打开接着改。
//
// 这个文件里**不写任何网址**（不引外部样式、字体、命名空间）：商店审核会扫包里出现的所有 URL。
import type { Meeting } from './meetings.ts'
import type { SavedUtterance } from './transcript.ts'
import type { PhotoWithBytes } from './docx.ts'
import { t } from '../i18n.ts'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
/** 文字里的换行保留成 <br> */
const text = (s: string) => esc(s).split('\n').join('<br>')
const mmss = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }

/** 分块转 base64：整个数组一次展开给 String.fromCharCode 会爆栈 */
function base64(u: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(bin)
}

const CSS = [
  'body{font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK JP","Noto Sans CJK SC",sans-serif;color:#1c1c1e;background:#fff;max-width:720px;margin:0 auto;padding:24px 16px 48px}',
  'h1{font-size:22px;line-height:1.3;margin:0 0 4px}',
  '.meta{color:#777;font-size:14px;margin:0 0 28px}',
  '.u,.ph{margin:0 0 18px}',
  '.h{font-size:14px;margin:0 0 2px}',
  '.t{color:#777;font-size:13px;margin-right:8px;font-variant-numeric:tabular-nums}',
  '.src{margin:0}',
  '.src.dim{color:#555;font-size:15px}',
  '.dst{margin:2px 0 0}',
  '.ph img{display:block;max-width:100%;height:auto;border-radius:6px}',
  '.cap{color:#555;font-size:15px;margin:4px 0 0}',
  '@media (prefers-color-scheme:dark){body{color:#e8e8ea;background:#111}.meta,.t{color:#999}.src.dim,.cap{color:#aaa}}',
  '@media print{body{max-width:none;padding:0}.u,.ph{break-inside:avoid}}',
].join('')

/**
 * 整份 .html 的文本。排法和 buildDocx 一样：每段发言前先放时间点不晚于它的照片，剩下的放最后。
 * label：说话人 → 显示名
 */
export function buildHtml(m: Meeting, utts: SavedUtterance[], label: (sp: string) => string, photos: PhotoWithBytes[]): string {
  const d = new Date(m.startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  const meta = [when, t('dur.min', { n: Math.max(1, Math.round(m.durationMs / 60000)) }),
    ...(utts.length ? [t('detail.segs', { n: utts.length })] : []), ...(photos.length ? [t('export.photos', { n: photos.length })] : [])].join(t('sep'))
  const out: string[] = []
  const ps = [...photos].sort((a, b) => a.atMs - b.atMs)
  const fig = (ph: PhotoWithBytes) => {
    out.push(`<div class="ph"><p class="h"><span class="t">${mmss(ph.atMs)}</span><b>${esc(t('photo.mark'))}</b></p>`
      + `<img alt="" width="${ph.w}" height="${ph.h}" src="data:image/jpeg;base64,${base64(ph.jpeg)}">`
      + (ph.caption ? `<p class="cap">${text(ph.caption)}</p>` : '') + '</div>')
  }
  const utt = (u: SavedUtterance) => {
    const l = label(u.speaker)
    const src = (u.src || u.dst).trim()
    const dst = (u.src ? u.dst : '').trim()
    const head = (u.startMs !== undefined ? `<span class="t">${mmss(u.startMs)}</span>` : '') + (l ? `<b>${esc(l)}</b>` : '')
    out.push('<div class="u">' + (head ? `<p class="h">${head}</p>` : '')
      + (src ? `<p class="src${dst ? ' dim' : ''}">${text(src)}</p>` : '')
      + (dst ? `<p class="dst">${text(dst)}</p>` : '') + '</div>')
  }
  let i = 0
  for (const u of utts) {
    if (u.startMs !== undefined) while (i < ps.length && ps[i].atMs <= u.startMs) fig(ps[i++])
    utt(u)
  }
  while (i < ps.length) fig(ps[i++])
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<title>${esc(m.title)}</title><style>${CSS}</style></head><body>`
    + `<h1>${esc(m.title)}</h1><p class="meta">${esc(meta)}</p>${out.join('')}</body></html>`
}
