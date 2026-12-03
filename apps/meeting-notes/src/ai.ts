// 「抓要点」：把会议最近一段的逐字稿发给 AI，只提取数字、日期、人名、决定、谁要做什么，回答流式拿回来。
//
// 两家可选：Anthropic（Claude，官方 SDK）或 OpenAI（直接 fetch，见 viaOpenAI 上的说明）。都从手机上的网页直连，Key 是用户自己在设置里填的、
// 只存在这台手机上（和 Soniox 的 Key 同一处境），所以要显式打开 dangerouslyAllowBrowser。
// 这个文件只管"一问一答"：不碰眼镜、不碰页面。提示词两家共用，输出格式由提示词管。
//
// 和 hear 的 ai.ts 同源，差别：多了 OpenAI；提示词是"提取"不是"解答"。
import Anthropic from '@anthropic-ai/sdk'

export type AiProvider = 'anthropic' | 'openai'
export type AiModelInfo = { id: string; name: string }

/**
 * 能选哪些模型**以接口返回的为准**：设置展开时用用户的 Key 问一遍（listModels），新出的模型会自己出现，
 * 官方标了停用／下线日期的不列。这里的几个只是后备 —— 没填 Key、没网、接口被拦，查不到的时候用。
 */
const FALLBACK_MODELS: Record<AiProvider, readonly AiModelInfo[]> = {
  anthropic: [
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
  ],
  openai: [
    { id: 'gpt-5.5', name: 'gpt-5.5' },
    { id: 'gpt-5.6-terra', name: 'gpt-5.6-terra' },
    { id: 'gpt-5.4-mini', name: 'gpt-5.4-mini' },
  ],
}
export const DEFAULT_MODEL: Record<AiProvider, string> = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-5.5' }
export const isProvider = (v: string): v is AiProvider => v === 'anthropic' || v === 'openai'
/** 模型 id 的形状（存下来的值、下拉框里的值都过一遍，防止别的东西混进请求） */
export const isModelOf = (p: AiProvider, v: string) =>
  p === 'anthropic' ? /^claude-[a-z0-9.-]+$/.test(v) : /^(gpt-[a-z0-9.-]+|o[0-9][a-z0-9.-]*)$/.test(v)

/** 下拉框里列哪些：查到了就用查到的（已经滤过、排过序），没查到用后备的 */
export function modelChoices(p: AiProvider, found: readonly AiModelInfo[]): AiModelInfo[] {
  const ok = found.filter((m) => isModelOf(p, m.id))
  return ok.length ? ok : [...FALLBACK_MODELS[p]]
}

/**
 * 选中哪个：原来选的还在列表里就保持；不在了（多半是被官方标了停用，从列表里滤掉了）就落到默认的，
 * 默认的也不在就用列表第一个（最新的）
 */
export function pickModel(p: AiProvider, list: readonly AiModelInfo[], want: string): string {
  if (list.some((m) => m.id === want)) return want
  // 存的是不带日期的别名（claude-haiku-4-5），接口给的是带日期的（claude-haiku-4-5-20251001）：是同一个模型，
  // 别因为名字对不上就悄悄换成默认的
  const dated = list.find((m) => m.id.startsWith(want + '-') && /^\d{8}$/.test(m.id.slice(want.length + 1)))
  if (want && dated) return dated.id
  if (list.some((m) => m.id === DEFAULT_MODEL[p])) return DEFAULT_MODEL[p]
  return list[0]?.id ?? DEFAULT_MODEL[p]
}

// 两家的模型列表接口都带「生命周期」字段（2026-10 实测；SDK 的类型定义里还没有其中几个，所以按原始 JSON 读）：
//   Anthropic  lifecycle: 'active' | …，deprecated_at / retires_at：标了停用就有日期
//   OpenAI     shutdown_date：定了下线日期就有值
type AnthropicRaw = { id: string; display_name?: string; lifecycle?: string | null; deprecated_at?: string | null; retires_at?: string | null }
type OpenAIRaw = { id: string; created?: number; shutdown_date?: string | null }

/** OpenAI 的列表里一大半不是这里要的：语音、图像、搜索、codex、embedding…… 只留通用的对话模型 */
const OPENAI_OTHER = /realtime|audio|search|codex|transcribe|tts|image|live|chat-latest|instruct|16k|-pro\b/
/** 带日期的快照（gpt-5.5-2026-04-23、gpt-3.5-turbo-0125）：和不带日期的别名是同一个模型，只列别名 */
const OPENAI_SNAPSHOT = /-(\d{4}-\d{2}-\d{2}|\d{4})$/

/** 从 OpenAI 的原始列表里挑出能选的。单独拎出来是为了能不连网测 */
export function filterOpenAI(raw: readonly OpenAIRaw[]): AiModelInfo[] {
  const chat = raw.filter((m) => isModelOf('openai', m.id) && /^(gpt-\d|o\d)/.test(m.id) && !OPENAI_OTHER.test(m.id))
  const out: (AiModelInfo & { created: number })[] = []
  for (const m of chat) {
    if (OPENAI_SNAPSHOT.test(m.id)) continue
    if (m.shutdown_date) continue
    // 别名自己没标日期、但它名下的快照全都定了下线日期（如 gpt-5 → gpt-5-2025-08-07）：也算要停用的
    const snaps = chat.filter((s) => s.id.startsWith(m.id + '-') && OPENAI_SNAPSHOT.test(s.id) && s.id.replace(OPENAI_SNAPSHOT, '') === m.id)
    if (snaps.length && snaps.every((s) => s.shutdown_date)) continue
    out.push({ id: m.id, name: m.id, created: m.created ?? 0 })
  }
  return out.sort((a, b) => b.created - a.created).map(({ id, name }) => ({ id, name }))
}

/** 从 Anthropic 的原始列表里挑出能选的（接口本来就是新的在前） */
export function filterAnthropic(raw: readonly AnthropicRaw[]): AiModelInfo[] {
  return raw
    .filter((m) => isModelOf('anthropic', m.id))
    .filter((m) => (m.lifecycle ?? 'active') === 'active' && !m.deprecated_at && !m.retires_at)
    .map((m) => ({ id: m.id, name: m.display_name || m.id }))
}

/** 这把 Key 现在能用的模型：新的在前，官方标了停用／下线的不列。查不到返回空数组（调用方用后备的） */
export async function listModels(p: AiProvider, apiKey: string): Promise<AiModelInfo[]> {
  if (!apiKey) return []
  try {
    if (p === 'anthropic') {
      const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 10_000 })
      const raw: AnthropicRaw[] = []
      for await (const m of client.models.list({ limit: 100 })) {
        raw.push(m as unknown as AnthropicRaw)
        if (raw.length >= 200) break
      }
      return filterAnthropic(raw)
    }
    return filterOpenAI(await listOpenAI(apiKey))
  } catch (e) {
    console.warn(`[ai] ${p} 模型列表没查到：`, e instanceof Error ? e.message : e)
    return []
  }
}


/**
 * 余额不足单独一类。Anthropic 来的是 400（正文 "Your credit balance is too low…"）或 402 billing_error，
 * OpenAI 是 insufficient_quota / credit_balance_exhausted。不认出来的话，400 会被当成"模型不认参数"白重发一次，
 * 最后显示成一段截断的 JSON，用户看不出是没钱了
 */
export const isBilling = (s: string) => /credit.balance|billing|insufficient_quota|quota_exceeded|current quota|no credits/i.test(s)
/** SDK 的 e.message 是「状态码 + 整段 JSON」，给人看的只取里面那句 message */
function apiDetail(e: InstanceType<typeof Anthropic.APIError>): string {
  const body = e.error as { error?: { type?: string; message?: string } } | undefined
  return [body?.error?.type, body?.error?.message].filter(Boolean).join(': ') || e.message
}
export type AiErrorKind = 'auth' | 'rate' | 'billing' | 'net' | 'refusal' | 'other'
export type AiResult = {
  text: string
  /** 从发出请求到第一个字回来（毫秒）；一个字都没回来是 null */
  firstMs: number | null
  totalMs: number
  /** 实际回答的模型 */
  model: string
  error?: { kind: AiErrorKind; detail: string }
  aborted?: boolean
}
export type AiRun = { abort: () => void; done: Promise<AiResult> }

const LANG_NAMES: Record<string, string> = { zh: 'Simplified Chinese', ja: 'Japanese', en: 'English', ko: 'Korean' }
const langName = (lang: string) => LANG_NAMES[lang] ?? `the language with code "${lang}"`

/** 系统提示。同一种回答语言下逐字不变（两家都能命中各自的提示缓存） */
const system = (lang: string) => `You help a person who is in a meeting and wears caption glasses. You receive a rough, automatically transcribed excerpt of the most recent part of the meeting. It may contain recognition errors. Each line is one speaker turn and starts with a label such as "[Speaker 1]" or a name; the labels come from automatic speaker recognition and are sometimes wrong. The most recent speech is at the end.

Your only job is to pull out the concrete facts that are easy to miss or mishear while listening:
- numbers and amounts (money, quantities, percentages, versions)
- dates, times, deadlines
- names of people, companies, products, places
- decisions that were made
- who is to do what (action items)

Reply in ${langName(lang)}, whatever language the meeting itself is in. Keep names and numbers exactly as spoken; do not convert units or currencies.

The answer is shown on a tiny display that fits nine short lines, so write plain text with no markdown, no headings, no preamble: one fact per line, at most eight lines, the most important first. Keep each line to roughly 25 characters in Chinese, Japanese or Korean, or 50 characters in other languages. If the excerpt contains none of these facts, reply with a single short line saying so.`

const userMsg = (transcript: string, lang: string) =>
  `Transcript excerpt:\n\n${transcript}\n\nWrite your answer in ${langName(lang)}.`

/**
 * 发请求时不带「推理强度」这个额外参数的模型：Claude Haiku（不认 effort，会报错），
 * 以及实际发过一次、因为参数被拒了的（查到的新模型，程序不认识它的脾气，试出来的）
 */
const plainModels = new Set<string>()
const isPlain = (model: string) => model.includes('haiku') || plainModels.has(model)

/**
 * 问一次。transcript：最近一段的逐字稿（main 拼的，每行「[人物N] 原话」）。lang：用哪种语言回答。
 * onText 每来一段就调一次，给的是**到目前为止的全文**。
 */
export function extract(o: {
  provider: AiProvider; apiKey: string; model: string; lang: string; transcript: string; onText: (full: string) => void
}): AiRun {
  return o.provider === 'anthropic' ? viaAnthropic(o) : viaOpenAI(o)
}

type Opts = Parameters<typeof extract>[0]

function viaAnthropic(o: Opts): AiRun {
  const client = new Anthropic({ apiKey: o.apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 30_000 })
  const t0 = Date.now()
  let text = ''
  let firstMs: number | null = null
  let aborted = false

  // Haiku 不认 effort（会报错）；Opus / Sonnet 用最低的 effort 把首字时间压下来。
  // 查来的新模型先按带参数发，被拒（400）就记下来、去掉再发一次
  const open = (fast: boolean) => client.beta.messages.stream({
    model: o.model,
    max_tokens: 2000,   // 思考的 token 也算在里面；回答的长短靠提示词管
    system: system(o.lang),
    messages: [{ role: 'user', content: userMsg(o.transcript, o.lang) }],
    ...(fast ? {} : { output_config: { effort: 'low' as const } }),
  })
  let stream = open(isPlain(o.model))
  let retried = isPlain(o.model)

  const attempt = async (): Promise<AiResult> => {
    let model: string = o.model
    try {
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          if (firstMs === null) firstMs = Date.now() - t0
          text += event.delta.text
          o.onText(text)
        }
      }
      const msg = await stream.finalMessage()
      model = msg.model
      if (msg.stop_reason === 'refusal') return { text, firstMs, totalMs: Date.now() - t0, model, error: { kind: 'refusal', detail: '' } }
      return { text, firstMs, totalMs: Date.now() - t0, model }
    } catch (e) {
      const totalMs = Date.now() - t0
      if (aborted || e instanceof Anthropic.APIUserAbortError) return { text, firstMs, totalMs, model, aborted: true }
      if (e instanceof Anthropic.APIError && isBilling(apiDetail(e))) return fail('billing', apiDetail(e))
      if (e instanceof Anthropic.BadRequestError && !retried && !text) {
        retried = true
        plainModels.add(o.model)
        console.warn(`[ai] ${o.model} 不认额外参数，去掉再发一次：${e.message}`)
        stream = open(true)
        return attempt()
      }
      // 从具体到一般。连不上（含跨域被拦 —— WebKit 只回一句 Load failed）单独一类，这是直连最可能出的问题
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return fail('auth', e.message)
      if (e instanceof Anthropic.RateLimitError) return fail('rate', e.message)
      if (e instanceof Anthropic.APIConnectionError) return fail('net', e.message)
      if (e instanceof Anthropic.APIError) return fail('other', `${e.status ?? ''} ${apiDetail(e)}`.trim())
      return fail('other', e instanceof Error ? e.message : String(e))
    }
    function fail(kind: AiErrorKind, detail: string): AiResult { return { text, firstMs, totalMs: Date.now() - t0, model, error: { kind, detail } } }
  }
  const done = attempt()
  return { abort: () => { aborted = true; stream.abort() }, done }
}

/**
 * OpenAI 不用官方 SDK，直接 fetch。原因：SDK 的代码里写着一串备用地址（各地区的 api、mTLS、OAuth 的 token 地址…），
 * 商店审核会扫包里出现的所有网址，不在 network.whitelist 里的一律点名退回（0.4.0 就是这么被拒的）。
 * 这里只用得到两个接口：/v1/responses（流式）和 /v1/models，全在 api.openai.com 下面。
 */
const OPENAI_API = 'https://api.openai.com/v1'

/** HTTP 出错时 OpenAI 回的 JSON 是 { error: { message } }；读不出来就用状态码 */
async function openaiError(r: Response): Promise<string> {
  try { const j = await r.json() as { error?: { message?: string } }; if (j.error?.message) return j.error.message } catch { /* */ }
  return `HTTP ${r.status}`
}

/** 读 SSE 流：按空行分事件，每个事件取 data: 那一行的 JSON，交给 onEvent。返回 false＝onEvent 要求停下 */
async function readSSE(body: ReadableStream<Uint8Array>, onEvent: (ev: { type?: string; [k: string]: unknown }) => boolean): Promise<void> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  const NL = String.fromCharCode(10)
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true }).split(String.fromCharCode(13)).join('')
    let cut: number
    while ((cut = buf.indexOf(NL + NL)) >= 0) {
      const chunk = buf.slice(0, cut)
      buf = buf.slice(cut + 2)
      const data = chunk.split(NL).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
      if (!data || data === '[DONE]') continue
      let ev: { type?: string; [k: string]: unknown }
      try { ev = JSON.parse(data) } catch { continue }
      if (!onEvent(ev)) { try { await reader.cancel() } catch { /* */ } return }
    }
  }
}

async function listOpenAI(apiKey: string): Promise<OpenAIRaw[]> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 10_000)
  try {
    const r = await fetch(OPENAI_API + '/models', { headers: { Authorization: 'Bearer ' + apiKey }, signal: ctl.signal })
    if (!r.ok) throw new Error(await openaiError(r))
    const j = await r.json() as { data?: OpenAIRaw[] }
    return Array.isArray(j.data) ? j.data : []
  } finally { clearTimeout(timer) }
}

function viaOpenAI(o: Opts): AiRun {
  const t0 = Date.now()
  let text = ''
  let firstMs: number | null = null
  let aborted = false
  const ctl = new AbortController()
  // 30 秒还没开始出字就放弃（出了字之后不限：回答本身就短）
  const timer = setTimeout(() => { if (firstMs === null) ctl.abort() }, 30_000)
  let retried = isPlain(o.model)

  // Responses API，流式；reasoning.effort 给最低档压首字时间（不认这个参数的模型被拒后去掉重发，同 Anthropic 那边）
  const open = (fast: boolean) => fetch(OPENAI_API + '/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + o.apiKey },
    body: JSON.stringify({
      model: o.model,
      instructions: system(o.lang),
      input: userMsg(o.transcript, o.lang),
      max_output_tokens: 2000,
      stream: true,
      ...(fast ? {} : { reasoning: { effort: 'low' } }),
    }),
    signal: ctl.signal,
  })

  const attempt = async (fast: boolean): Promise<AiResult> => {
    let model: string = o.model
    let failure: AiResult | null = null
    try {
      const r = await open(fast)
      if (!r.ok || !r.body) {
        const detail = await openaiError(r)
        if (isBilling(detail)) return fail('billing', detail)
        if (r.status === 400 && !retried && !text) {
          retried = true
          plainModels.add(o.model)
          console.warn(`[ai] ${o.model} 不认额外参数，去掉再发一次：${detail}`)
          return attempt(true)
        }
        if (r.status === 401 || r.status === 403) return fail('auth', detail)
        if (r.status === 429) return fail('rate', detail)
        return fail('other', `${r.status} ${detail}`)
      }
      await readSSE(r.body, (ev) => {
        if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
          if (firstMs === null) firstMs = Date.now() - t0
          text += ev.delta
          o.onText(text)
        } else if (ev.type === 'response.completed') {
          const resp = ev.response as { model?: string } | undefined
          if (resp?.model) model = resp.model
        } else if (ev.type === 'response.failed') {
          const resp = ev.response as { error?: { message?: string } } | undefined
          failure = fail('other', resp?.error?.message ?? 'failed'); return false
        } else if (ev.type === 'response.incomplete') {
          const resp = ev.response as { incomplete_details?: { reason?: string } } | undefined
          if (resp?.incomplete_details?.reason === 'content_filter') { failure = fail('refusal', 'content_filter'); return false }
        } else if (ev.type === 'error') {
          // 流开始之后才出的错（余额用完也是这样来的：HTTP 200，流里一条 error）。内容在 ev.error 底下，老格式在 ev.message
          const err = (ev.error ?? {}) as { type?: string; code?: string; message?: string }
          const detail = err.message ?? (typeof ev.message === 'string' ? ev.message : 'error')
          const code = `${err.type ?? ''} ${err.code ?? ''}`
          failure = fail(isBilling(code) ? 'billing' : /rate_limit/.test(code) ? 'rate' : 'other', detail); return false
        }
        return true
      })
      return failure ?? { text, firstMs, totalMs: Date.now() - t0, model }
    } catch (e) {
      if (aborted) return { text, firstMs, totalMs: Date.now() - t0, model, aborted: true }
      // fetch 本身抛出来的（连不上、跨域被拦、超时）——WebKit 只回一句 Load failed
      const timedOut = e instanceof DOMException && e.name === 'AbortError'
      return fail('net', timedOut ? 'timeout' : e instanceof Error ? e.message : String(e))
    } finally {
      clearTimeout(timer)
    }
    function fail(kind: AiErrorKind, detail: string): AiResult { return { text, firstMs, totalMs: Date.now() - t0, model, error: { kind, detail } } }
  }
  const done = attempt(isPlain(o.model))
  return { abort: () => { aborted = true; ctl.abort() }, done }
}
