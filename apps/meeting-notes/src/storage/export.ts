// 导出：音频（各段 Opus 包拼成一个 ogg）、记录（Word .docx，照片按时间点内嵌，见 docx.ts）→ 分享面板 / 下载（share.ts）。
//
// 记录原来导 txt。改成 Word 是为了把会中拍的照片插进发言之间，而且导出去还能接着编辑（用户要求）。
import type { Meeting, Meetings } from './meetings.ts'
import { DOCX_MIME, type PhotoWithBytes } from './docx.ts'
import { oggFromPackets } from './opus.ts'
import { shareOrDownload, type ShareResult } from './share.ts'
import { t } from '../i18n.ts'

/**
 * 导出文件名：标题 + 时间戳 + 扩展名，**非法字符全部换成下划线**。
 * 实测：Chromium 的 navigator.share 对文件名做校验，带 `/` `:` 这类字符的文件
 * 直接 NotAllowedError: Permission denied（2 ms 内拒，看不出是文件名的事）。
 * 默认标题「会议 10/2 23:34」正好踩在这上面。
 */
export function safeName(m: Meeting, ext: string): string {
  const d = new Date(m.startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
  return `${m.title.replace(/[\\/:*?"<>|]/g, '_')}-${stamp}.${ext}`
}

/** 把这场会议的全部音频段拼成一个 ogg（几十 KB 到几 MB，很快，不超手势时限） */
export async function buildOgg(store: Meetings, m: Meeting): Promise<File> {
  const packets = await store.audioPackets(m)
  if (!packets.length) throw new Error(t('export.noAudio'))
  // MIME 要精确（见 share.ts 的教训）
  return new File([oggFromPackets(packets)], safeName(m, 'ogg'), { type: 'audio/ogg' })
}

export async function exportAudio(store: Meetings, m: Meeting): Promise<ShareResult> {
  let file: File
  try { file = await buildOgg(store, m) } catch (e) { return { ok: false, reason: (e as Error).message } }
  return shareOrDownload(file, m.title)
}

/** 读出这场会议的照片正图（JPEG 字节），给 buildDocx 内嵌。读不出的那张跳过 */
export async function photosWithBytes(store: Meetings, m: Meeting): Promise<PhotoWithBytes[]> {
  const out: PhotoWithBytes[] = []
  for (const ph of await store.photos(m.id)) {
    try {
      const b = await store.getPhotoBlob(m.id, ph.seq)
      if (b) out.push({ ...ph, jpeg: b })
    } catch (e) { console.warn('[export] 照片读不出来，跳过', ph.seq, e) }
  }
  return out
}

export function shareDocx(name: string, docx: Uint8Array): Promise<ShareResult> {
  // 类型要精确（见 share.ts 的教训）。Chromium 的分享白名单里没有 docx；iOS 的 WebKit 分享面板能收
  return shareOrDownload(new File([docx as BlobPart], name, { type: DOCX_MIME }), name)
}

/** Android 用：记录的 html 版（照片内嵌，html.ts）；面板连 html 也不收时退到纯文字 txt */
export function shareHtml(name: string, html: string, text: string): Promise<ShareResult> {
  const alt = new File([text], name.replace(/[.]html$/, '.txt'), { type: 'text/plain' })
  return shareOrDownload(new File([html], name, { type: 'text/html' }), name, alt)
}
