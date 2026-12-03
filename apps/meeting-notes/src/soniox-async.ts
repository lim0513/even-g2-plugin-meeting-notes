// Soniox 异步转写（会后精修，设计书 §7.1）。REST，浏览器直连（实测 api.soniox.com 的 CORS 是 *）。
//
//   POST /v1/files                       传音频（multipart，字段名 file）
//   POST /v1/transcriptions              建任务 { model, file_id, ... }
//   GET  /v1/transcriptions/{id}         轮询 status：queued / processing / completed / error
//   GET  /v1/transcriptions/{id}/transcript   取 tokens（形状同实时，全部 is_final）
//   DELETE /v1/transcriptions/{id}、/v1/files/{id}   取完就删，别把会议留在对方服务器上
//
// 异步模型拿到整段音频再做说话人区分，比实时准得多（官方文档明说）。
import type { SonioxResponse, SonioxToken } from './core/tokens.ts'
import { sonioxApiUrl, type SonioxRegion } from 'even-kit/soniox'
import { t } from './i18n.ts'


export type AsyncProgress = { stage: 'upload' | 'queued' | 'processing' | 'fetch' | 'cleanup'; detail?: string }

type Opts = {
  apiKey: string
  /** Key 所在区域（设置里存好的） */
  region?: SonioxRegion
  target: string
  hints: string[]
  context: Record<string, unknown>
  onProgress: (p: AsyncProgress) => void
}

async function call<T>(api: string, apiKey: string, method: string, path: string, body?: BodyInit, json = true): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` }
  if (json && body) headers['Content-Type'] = 'application/json'
  const r = await fetch(api + path, { method, headers, body })
  if (!r.ok) {
    let msg = `${r.status}`
    try { const e = await r.json(); msg = e.error_type ? `${e.error_type}: ${e.error_message ?? ''}` : JSON.stringify(e).slice(0, 200) } catch { /* */ }
    throw new Error(`Soniox ${method} ${path} → ${msg}`)
  }
  if (r.status === 204) return undefined as T
  return r.json() as Promise<T>
}

/** 整个流程：传文件 → 建任务 → 等完成 → 取 tokens → 清理。返回 tokens（全部 final） */
export async function transcribeAsync(file: File, o: Opts): Promise<SonioxToken[]> {
  const api = sonioxApiUrl(o.region ?? '')   // Key 所在区域的域名（美国／日本／欧盟／印度）
  o.onProgress({ stage: 'upload', detail: `${(file.size / 1048576).toFixed(1)} MB` })
  const fd = new FormData()
  fd.append('file', file, file.name)
  const up = await call<{ id: string }>(api, o.apiKey, 'POST', '/files', fd, false)

  let txId = ''
  try {
    const body = {
      model: 'stt-async-v6',
      // Soniox 使用记录里按它分开统计（会中字幕是 meeting-notes/live）
      client_reference_id: 'meeting-notes/refine',
      file_id: up.id,
      ...(o.hints.length ? { language_hints: o.hints } : {}),
      enable_speaker_diarization: true,
      enable_language_identification: true,
      ...(o.target ? { translation: { type: 'one_way', target_language: o.target } } : {}),
      ...(Object.keys(o.context).length ? { context: o.context } : {}),
    }
    const tx = await call<{ id: string; status: string }>(api, o.apiKey, 'POST', '/transcriptions', JSON.stringify(body))
    txId = tx.id
    o.onProgress({ stage: 'queued' })

    // 轮询。一小时音频通常几十秒到几分钟
    const t0 = Date.now()
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000))
      const s = await call<{ status: string; error_message?: string }>(api, o.apiKey, 'GET', `/transcriptions/${txId}`)
      if (s.status === 'completed') break
      if (s.status === 'error') throw new Error(t('async.fail', { e: s.error_message ?? 'error' }))
      o.onProgress({ stage: s.status === 'queued' ? 'queued' : 'processing', detail: t('seconds', { n: Math.round((Date.now() - t0) / 1000) }) })
      if (Date.now() - t0 > 30 * 60_000) throw new Error(t('async.timeout'))
    }

    o.onProgress({ stage: 'fetch' })
    const tr = await call<SonioxResponse>(api, o.apiKey, 'GET', `/transcriptions/${txId}/transcript`)
    return (tr.tokens ?? []).map((t) => ({ ...t, is_final: true }))
  } finally {
    o.onProgress({ stage: 'cleanup' })
    // 清理失败不影响结果，但要留日志
    if (txId) call(api, o.apiKey, 'DELETE', `/transcriptions/${txId}`).catch((e) => console.warn('[async] 删任务失败:', e))
    call(api, o.apiKey, 'DELETE', `/files/${up.id}`).catch((e) => console.warn('[async] 删文件失败:', e))
  }
}
