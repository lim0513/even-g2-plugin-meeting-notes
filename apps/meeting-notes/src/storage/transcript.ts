// 逐字稿的持久化（SDK 存储，见 meetings.ts）与导出。
//
// 录音期间每隔几秒把**已定稿**的发言段存一次（未定稿的下次响应会变，不存）。
// 说话人的名字（用户起的）和逐字稿存在一起。
import type { Utterance } from '../core/tokens.ts'
import type { Meeting, Meetings } from './meetings.ts'
import { t, person } from '../i18n.ts'

/**
 * 存盘的形状：只留定稿文本。startMs（段起点，跳转用）/ marks（句子级，播放时高亮用）是录音里的位置（0.1.14 起才存，旧记录没有，
 * 没有就是不能点句子跳转，别的不受影响）
 */
export type SavedUtterance = { speaker: string; src: string; dst: string; startMs?: number; marks?: [number, number][] }
export type SavedTranscript = {
  utterances: SavedUtterance[]
  names: Record<string, string>
  /** 已用 Soniox 异步重转过（§7.1）。此时 utterances 是精修版，realtime 留着实时草稿作对照 */
  refined?: boolean
  realtime?: SavedUtterance[]
}

const strip = (s: string) => s.replace(/<(?:end|fin)>/g, '')

export async function saveTranscript(
  store: Meetings, meetingId: string, utts: Pick<Utterance, 'speaker' | 'src' | 'dst' | 'startMs' | 'marks'>[], names: Record<string, string>,
  extra: Pick<SavedTranscript, 'refined' | 'realtime'> = {},
): Promise<void> {
  const rows: SavedUtterance[] = utts
    .filter((u) => u.src || u.dst)
    .map((u) => ({
      speaker: u.speaker, src: u.src, dst: u.dst,
      ...(u.startMs !== undefined ? { startMs: Math.round(u.startMs) } : {}),
      ...(u.marks?.length ? { marks: u.marks.map(([at, ms]): [number, number] => [at, Math.round(ms)]) } : {}),
    }))
  const payload: SavedTranscript = { utterances: rows, names, ...extra }
  await store.putTranscript(meetingId, payload)
}

export async function loadTranscript(store: Meetings, meetingId: string): Promise<SavedTranscript> {
  const o = await store.getTranscript<Partial<SavedTranscript>>(meetingId)
  if (!o) return { utterances: [], names: {} }
  const clean = (rows: SavedUtterance[]) => rows.map((u) => ({ ...u, src: strip(u.src), dst: strip(u.dst) }))
  return {
    utterances: clean(Array.isArray(o.utterances) ? o.utterances : []), names: o.names ?? {},
    refined: o.refined, realtime: Array.isArray(o.realtime) ? o.realtime : undefined,
  }
}

/** 按首次出现顺序编号、用户起过名的用名字 —— 和 Transcript.label 同一规则，给回看/导出用 */
export function labeler(names: Record<string, string>, showLabels = true): (sp: string) => string {
  const no = new Map<string, number>()
  return (sp) => {
    if (!showLabels) return ''
    if (names[sp]) return names[sp]
    let n = no.get(sp)
    if (n === undefined) { n = no.size + 1; no.set(sp, n) }
    return person(n)
  }
}

/**
 * 纯文本：标题、时间，然后每段「[人物N]」+「原文: …」+「译文: …」。
 * 每行带固定前缀，是为了之后交给 LLM（或人）时不用猜哪行是什么。
 * 没被翻译的发言（用户自己说目标语言）只有一行，也标「原文」—— 它本来就是原话。
 */
export function transcriptText(m: Meeting, utts: SavedUtterance[], label: (sp: string) => string): string {
  const d = new Date(m.startedAt)
  const p = (n: number) => String(n).padStart(2, '0')
  const head = `${m.title}\n${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}\n`
  const body = utts.map((u) => {
    const l = label(u.speaker)
    const src = (u.src || u.dst).trim()
    const dst = (u.src ? u.dst : '').trim()
    return [l ? `[${l}]` : '', src ? `${t('tx.src')}: ${src}` : '', dst ? `${t('tx.dst')}: ${dst}` : ''].filter(Boolean).join('\n')
  }).join('\n\n')
  return head + '\n' + body + '\n'
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* 走下面 */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch { return false }
}
