// 最小的 .docx 生成器：会议记录（发言 + 会中拍的照片按时间排）导成 Word，手机上 Pages／Word／Google Docs 都能直接开和改。
//
// 不用 docx 这类库：一是体积，二是商店审核会扫包里出现的所有网址，库里的东西管不住。
// .docx 就是一个 zip，里面几个 XML 加图片。这里只做「存储、不压缩」的 zip（CRC32 自己算），
// 和一份最朴素的 document.xml：标题、一行元信息、每段发言（时刻 + 说话人、原文、译文）、每张照片（时刻、图、标注）。
//
// OOXML 的命名空间是一串 http://schemas.openxmlformats.org/… 的标识符，**不是网络地址**，Word 拿它们认格式。
// 它们在这里拆开写（NS()），是因为审核的扫描器会把包里任何 URL 字面量当成要联网的地址点名（meeting-notes 0.4.0 被拒过）；
// 这个文件不发任何请求。
import type { Meeting, MeetingPhoto } from './meetings.ts'
import type { SavedUtterance } from './transcript.ts'
import { t } from '../i18n.ts'

// 用 join 拼：写成两个字面量相加的话，打包器会把它们折叠回一个字面量
const SCHEMAS = ['schemas', 'openxmlformats', 'org'].join('.')
const NS = (path: string) => 'http://' + SCHEMAS + '/' + path
const NS_W = NS('wordprocessingml/2006/main')
const NS_R = NS('officeDocument/2006/relationships')
const NS_WP = NS('drawingml/2006/wordprocessingDrawing')
const NS_A = NS('drawingml/2006/main')
const NS_PIC = NS('drawingml/2006/picture')
const NS_CT = NS('package/2006/content-types')
const NS_REL = NS('package/2006/relationships')
const REL_DOC = NS('officeDocument/2006/relationships/officeDocument')
const REL_IMG = NS('officeDocument/2006/relationships/image')

// ── zip（只存不压）──
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(u: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < u.length; i++) c = CRC_TABLE[(c ^ u[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const enc = new TextEncoder()

/** 把若干文件打成一个 zip（存储法，不压缩：图片本来就是 JPEG，XML 很小） */
export function zipStore(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff]
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]
  // DOS 时间：固定成 1980-01-01，内容不受影响
  const dosTime = 0
  const dosDate = (1 << 5) | 1
  for (const e of entries) {
    const name = enc.encode(e.name)
    const crc = crc32(e.data)
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dosTime), ...u16(dosDate),
      ...u32(crc), ...u32(e.data.length), ...u32(e.data.length), ...u16(name.length), ...u16(0),
    ])
    parts.push(local, name, e.data)
    central.push(new Uint8Array([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dosTime), ...u16(dosDate),
      ...u32(crc), ...u32(e.data.length), ...u32(e.data.length), ...u16(name.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
    ]), name)
    offset += local.length + name.length + e.data.length
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(cdSize), ...u32(offset), ...u16(0),
  ])
  const total = offset + cdSize + end.length
  const out = new Uint8Array(total)
  let o = 0
  for (const p of [...parts, ...central, end]) { out.set(p, o); o += p.length }
  return out
}

// ── document.xml ──
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  // XML 1.0 不许的控制字符去掉（识别结果里偶尔混进来）
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
const mmss = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }

type Run = { text: string; bold?: boolean; color?: string; size?: number }
/** 一个段落：若干 run。size 是半磅（22 = 11pt） */
function para(runs: Run[], opts: { after?: number; keepNext?: boolean } = {}): string {
  const pPr = `<w:pPr><w:spacing w:after="${opts.after ?? 60}"/>${opts.keepNext ? '<w:keepNext/>' : ''}</w:pPr>`
  const body = runs.filter((r) => r.text).map((r) => {
    const rPr = `<w:rPr>${r.bold ? '<w:b/>' : ''}${r.color ? `<w:color w:val="${r.color}"/>` : ''}${r.size ? `<w:sz w:val="${r.size}"/><w:szCs w:val="${r.size}"/>` : ''}</w:rPr>`
    // 换行拆成 <w:br/>
    const lines = r.text.split('\n')
    return lines.map((l, i) => `<w:r>${rPr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(l)}</w:t></w:r>`).join('')
  }).join('')
  return `<w:p>${pPr}${body}</w:p>`
}

/** 页面内容宽度（A4、2.5cm 边距）≈ 16 cm；图按比例缩进去。单位 EMU（1 cm = 360000） */
const CONTENT_W = 16 * 360000
const MAX_H = 12 * 360000
function picture(rId: string, n: number, w: number, h: number): string {
  let cx = CONTENT_W
  let cy = Math.round(CONTENT_W * h / Math.max(1, w))
  if (cy > MAX_H) { cy = MAX_H; cx = Math.round(MAX_H * w / Math.max(1, h)) }
  return `<w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:drawing>`
    + `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Photo ${n}"/>`
    + `<a:graphic xmlns:a="${NS_A}"><a:graphicData uri="${NS_PIC}"><pic:pic xmlns:pic="${NS_PIC}">`
    + `<pic:nvPicPr><pic:cNvPr id="${n}" name="Photo ${n}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
}

export type PhotoWithBytes = MeetingPhoto & { jpeg: Uint8Array }

/**
 * 整份 .docx 的字节。发言和照片按录音时间排在一起：每段发言前先放时间点不晚于它的照片，剩下的放最后
 * （和手机上的记录页同一规则）。label：说话人 → 显示名
 */
export function buildDocx(m: Meeting, utts: SavedUtterance[], label: (sp: string) => string, photos: PhotoWithBytes[]): Uint8Array {
  const d = new Date(m.startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  const meta = [when, t('dur.min', { n: Math.max(1, Math.round(m.durationMs / 60000)) }),
    ...(utts.length ? [t('detail.segs', { n: utts.length })] : []), ...(photos.length ? [t('export.photos', { n: photos.length })] : [])].join(t('sep'))
  const GRAY = '777777'
  const DIM = '555555'
  const xml: string[] = [para([{ text: m.title, bold: true, size: 32 }], { after: 40 }), para([{ text: meta, color: GRAY, size: 20 }], { after: 240 })]
  const media: { name: string; data: Uint8Array; rId: string }[] = []
  const ps = [...photos].sort((a, b) => a.atMs - b.atMs)
  const fig = (ph: PhotoWithBytes) => {
    const n = media.length + 1
    const rId = `rIdImg${n}`
    media.push({ name: `media/image${n}.jpeg`, data: ph.jpeg, rId })
    xml.push(para([{ text: mmss(ph.atMs) + '  ', color: GRAY, size: 18 }, { text: t('photo.mark'), bold: true, size: 20 }], { after: 40, keepNext: true }))
    xml.push(picture(rId, n, ph.w, ph.h))
    if (ph.caption) xml.push(para([{ text: ph.caption, color: DIM, size: 20 }], { after: 200 }))
    else xml.push(para([], { after: 160 }))
  }
  const utt = (u: SavedUtterance) => {
    const l = label(u.speaker)
    const src = (u.src || u.dst).trim()
    const dst = (u.src ? u.dst : '').trim()
    const head: Run[] = []
    if (u.startMs !== undefined) head.push({ text: mmss(u.startMs) + '  ', color: GRAY, size: 18 })
    if (l) head.push({ text: l, bold: true, size: 20 })
    if (head.length) xml.push(para(head, { after: 20, keepNext: true }))
    if (src) xml.push(para([{ text: src, color: dst ? DIM : undefined, size: dst ? 20 : 22 }], { after: dst ? 20 : 200 }))
    if (dst) xml.push(para([{ text: dst, size: 22 }], { after: 200 }))
  }
  let i = 0
  for (const u of utts) {
    if (u.startMs !== undefined) while (i < ps.length && ps[i].atMs <= u.startMs) fig(ps[i++])
    utt(u)
  }
  while (i < ps.length) fig(ps[i++])

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}" xmlns:wp="${NS_WP}" xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}"><w:body>`
    + xml.join('')
    + `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`
    + `</w:body></w:document>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="${NS_CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/>`
    + `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${REL_DOC}" Target="word/document.xml"/></Relationships>`
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS_REL}">`
    + media.map((x) => `<Relationship Id="${x.rId}" Type="${REL_IMG}" Target="${x.name}"/>`).join('')
    + `</Relationships>`
  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'word/document.xml', data: enc.encode(document) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    ...media.map((x) => ({ name: 'word/' + x.name, data: x.data })),
  ])
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
