// 手机界面的独立测试页（只在 dev 期用：http://127.0.0.1:5175/ui-test.html）。
// 不等眼镜 bridge，直接挂 ui.ts、塞假数据，方便在普通浏览器里查布局/滚动问题。
//   ?view=detail（默认）  会议记录画面，80 段
//   ?view=home            首页，12 场会议
//   &ask=refine|delete|retitle  直接弹出确认框／改名框（看样式用）
//   &deleting=1           第一条记录处于「正在删除…」的状态（持续 60 秒）
//   &open=1               第一条记录处于左滑打开的状态（看露出的两个按钮）
//   &keys=1               设置里带上 .env.local 的 AI Key（模型下拉框会真的去查接口）
//   ?view=live            录音画面：每 300ms 喂一批假 token（window.__live 里能拿到 Transcript）
import { mountUi, showDetail, setMeetings, setPlayer, setRecording, setTranscript, setAi, ask, askText, setLivePhotos } from './ui.ts'
import { Transcript } from './core/tokens.ts'
import { DEFAULTS } from './settings.ts'
import { setLang, resolveLang, t } from './i18n.ts'
import type { Meeting } from './storage/meetings.ts'

const q = new URLSearchParams(location.search)
setLang(resolveLang(q.get('lang') ?? 'zh'))
const noop = () => {}
// &keys=1：把 .env.local 里的 AI Key 带进设置（看模型下拉框从接口读到什么；会真的请求两家的模型列表）
const envKeys = q.get('keys') ? { claudeKey: String(import.meta.env.VITE_CLAUDE_KEY ?? ''), openaiKey: String(import.meta.env.VITE_OPENAI_KEY ?? '') } : {}
mountUi({ ...DEFAULTS, apiKey: 'x', ...envKeys }, {
  onSave: noop, onStart: noop, onPause: noop, onStop: noop, onExport: noop, onDelete: () => new Promise((r) => setTimeout(r, q.get('deleting') ? 60000 : 4000)), onRetitle: noop,
  onOpen: (id) => { (window as unknown as { __open: string }).__open = id }, onCopyText: noop, onExportDocx: noop, onRefine: noop, onRename: noop, hasKey: () => true, onPhoto: noop, onPhotoFile: async () => null, onSharePhoto: noop, onPhotoCaption: noop,
  onTranslate: (id, target) => { (window as unknown as { __tr: unknown }).__tr = { id, target } },
  // 抓要点：半秒后假装 AI 流式回了三行
  onExtract: () => {
    setAi('live', '', 'AI 读稿中…')
    setTimeout(() => setAi('live', ['交货：3 月底，验收 4 月第 1 周', '预算：按上次方案，待部长批准', '下周会议正式决定'].join('\n'), 'fake · 首字 0.6 秒，写完 1.4 秒'), 600)
  },
  hasAi: () => true,
  // 假录音：170 秒 440 Hz 的 WAV，半秒后交给播放栏（模拟拼 ogg 的等待）
  onPlay: (id) => { if (id) setTimeout(() => setPlayer(id, fakeWav()), 1500) },
})

function fakeWav(): File {
  const rate = 8000, n = rate * 170
  const b = new DataView(new ArrayBuffer(44 + n * 2))
  const str = (o: number, v: string) => { for (let i = 0; i < v.length; i++) b.setUint8(o + i, v.charCodeAt(i)) }
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true)
  b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true)
  str(36, 'data'); b.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.sin(i / rate * 2 * Math.PI * 440) * 3000, true)
  return new File([b.buffer], 'fake.wav', { type: 'audio/wav' })
}

const meeting = (i: number): Meeting => ({
  id: `m${i}`, title: `会议 10/${i + 1} 10:00`, startedAt: Date.now() - i * 86400000, endedAt: Date.now(),
  durationMs: 3600_000, audioSegments: 60, audioBytes: 7_000_000, sessions: 1, status: 'done', refined: i % 2 === 0,
})
// 第 2 场（下标 1）是只录音、没精修的：按钮是 导出音频／精修／翻译，列表上给「转成文字」，点进去是空白页 + 两个按钮
const recOnlyMeeting: Meeting = { ...meeting(1), refined: false, recordOnly: true }
setMeetings(Array.from({ length: 12 }, (_, i) => (i === 1 ? recOnlyMeeting : meeting(i))), null)

if ((q.get('view') ?? 'detail') === 'detail') {
  const n = Number(q.get('n') ?? 80)
  const utts = Array.from({ length: n }, (_, i) => ({
    speaker: String((i % 3) + 1),
    src: `第 ${i + 1} 段の原文です。来週の見積もりの件について確認したいことがあります。`,
    dst: `这是第 ${i + 1} 段的译文。关于下周报价的事情有几点想确认一下。`,
    // 每段 2 秒、两句话：第二句从「来週」开始，晚 1 秒
    startMs: i * 2000,
    marks: [[0, i * 2000], [`第 ${i + 1} 段の原文です。`.length, i * 2000 + 1000]] as [number, number][],
  }))
  const no = new Map<string, number>()
  const label = (sp: string) => { let k = no.get(sp); if (k === undefined) { k = no.size + 1; no.set(sp, k) } return `人物${k}` }
  // &bare=1：只有录音、还没有文字的会议
  if (q.get('bare')) showDetail(recOnlyMeeting, [], {}, label)
  else showDetail(meeting(0), utts, {}, label, utts.slice(0, 10))
}

if (q.get('open')) document.querySelector('.meeting')?.classList.add('open')
// &deleting=1：点第一条的删除并确认，看「正在删除…」的样子（假删除 60 秒后结束，这一行会恢复）
if (q.get('deleting')) {
  document.querySelector<HTMLElement>('.m-delete')?.click()
  setTimeout(() => document.querySelector<HTMLElement>('#ask [data-ok="1"]')?.click(), 300)
}
if (q.get('ask') === 'retitle') void askText(t('retitle'), '会议 10/1 10:00')
else if (q.get('ask')) void ask(t(q.get('ask') === 'delete' ? 'confirm.delete' : 'confirm.refineAgain'), q.get('ask') === 'delete' ? t('delete') : t('confirm.ok'), q.get('ask') === 'delete')

if (q.get('view') === 'live') {
  const tr = new Transcript('zh')
  ;(window as unknown as { __live: Transcript }).__live = tr
  setRecording('recording', 0, 0, '测试会议')
  let n = 0
  setInterval(() => {
    n++
    const sp = String(Math.floor(n / 12) % 3 + 1)
    // 一个定稿 token + 一个每次都变的未定稿尾巴
    tr.feed({ tokens: [
      { text: `第${n}句。`, is_final: true, speaker: sp, translation_status: 'original' },
      { text: `译${n}。`, is_final: true, speaker: sp, translation_status: 'translation' },
      { text: `未定稿${n % 7}`, is_final: false, speaker: sp, translation_status: 'original' },
    ] })
    // ?photos=1：逐字稿里夹一张假照片的标记
    if (new URLSearchParams(location.search).has('photos')) {
      const c = document.createElement('canvas'); c.width = 240; c.height = 160
      const g = c.getContext('2d')!; g.fillStyle = '#ddd'; g.fillRect(0, 0, 240, 160); g.fillStyle = '#222'; g.font = 'bold 22px sans-serif'; g.fillText('WHITEBOARD', 40, 90)
      setLivePhotos('x', [{ seq: 0, atMs: 65_000, bytes: 1, w: 240, h: 160, thumb: c.toDataURL('image/jpeg', 0.6), caption: '白板第一页' }])
    }
    setTranscript(tr)
  }, 300)
}
