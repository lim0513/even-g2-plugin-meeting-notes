// 手机侧界面，三个画面按状态切换（界面在 0.2.4 之后重新设计过）：
//   home    标题 + 设置（平时收着）→ 开始录音 → 会议列表（左边一列是日期，每场只留一句状态和「下一步」）
//   live    录音中：计时是最大的字、前面一个红方块；下面是实时的字，正在说的一句最大；暂停/结束固定在底部
//   detail  会议记录：导出文字 / 导出音频 / 更多（精修、翻译）；每段一行「时刻 + 说话人」，字铺满整行；底部播放
// 配色和 hear 是同一套（Even 给手机页的规范：底 #111111、黄色只给「现在要点的按钮」）。
// 红色只表示「正在录音」和「结束」。**眼镜的绿色不出现在手机页上。**
// 滚动方式没动：所有画面都跟着整页滚，不做内嵌滚动区（iOS 上内嵌区滑到边界会卡住，踩过两次）。
// 做法参考 soniox-translate（MIT）：<details> 做折叠，没填 Key 时默认展开。
// 文案全部走 i18n.ts 的 t()；换语言时 main.ts 重新调一次 mountUi()。
import type { Settings } from './settings.ts'
import type { Transcript } from './core/tokens.ts'
import type { Meeting, MeetingPhoto } from './storage/meetings.ts'
import type { SavedUtterance } from './storage/transcript.ts'
import type { RecState } from './recorder.ts'
import { LANGUAGES, LANG_CODES, parseHints } from 'even-kit/languages'
import { t, person, LANGS, LANG_NAMES } from './i18n.ts'
import { isAndroid } from './storage/share.ts'
import { isProvider, listModels, modelChoices, pickModel, type AiProvider, type AiModelInfo } from './ai.ts'

type Status = 'rec' | 'paused' | 'idle' | 'setup' | 'error'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`

export type UiHandlers = {
  onSave: (s: Settings) => void
  onStart: (title: string, ctx: MeetingCtx, recordOnly: boolean) => void
  onPause: () => void
  onStop: () => void
  onExport: (id: string) => void
  /** 删完（或失败并已提示）才 resolve：长会议要一段段清音频，得几秒，这期间列表上那一行显示「正在删除…」 */
  onDelete: (id: string) => Promise<void>
  /** 改会议名称（列表左滑露出的蓝色按钮）。title 已去掉首尾空白、非空 */
  onRetitle: (id: string, title: string) => void
  /** 打开某场会议的文字记录 */
  onOpen: (id: string) => void
  /** 会中拍了一张照片（原始文件，main 负责缩和存） */
  onPhoto: (file: File) => void
  /** 读某张照片的正图（放大看、分享用）；读不到 null */
  onPhotoFile: (meetingId: string, seq: number) => Promise<File | null>
  onSharePhoto: (meetingId: string, seq: number) => void
  /** 给照片写一句标注（空串＝清掉） */
  onPhotoCaption: (meetingId: string, seq: number, caption: string) => void
  onCopyText: (id: string) => void
  /** 导出记录：Word（.docx），发言和照片按时间排、照片内嵌 */
  onExportDocx: (id: string) => void
  /** 会后精修：Soniox 异步重转 */
  onRefine: (id: string) => void
  /** 用户点了播放才调：main 把音频拼好后调 setPlayer(id, file)。空 id＝播放器报错 */
  onPlay: (id: string) => void
  /** 记录画面的「翻译」：用 target 语言重新转写这场会议（等同精修） */
  onTranslate: (id: string, target: string) => void
  /** 填了 Soniox Key 没有。翻译要先选语言，没 Key 的话在点「翻译」那一下就说，别等选完语言才报 */
  hasKey: () => boolean
  /** 给说话人起名（空串＝清掉）。live＝当前会议，detail＝正在回看的那场 */
  onRename: (scope: 'live' | 'detail', speaker: string, name: string) => void
  /** 抓要点：live＝正在录的这场最近一段；detail＝回看的那场（整场）。结果由 main 调 setAi 回填 */
  /** 抓要点：只有录音中的这一场。会议记录页上的「整场抓要点」去掉了（用户：导出后另行总结更好） */
  onExtract: () => void
  /** 当前选的 AI 填了 Key 没有（按钮灰不灰、眼镜单击做不做） */
  hasAi: () => boolean
}

export type MeetingCtx = { terms: string; translationTerms: string; general: string; text: string }

/** 读「本次会议背景」四项 */
function readCtx(): MeetingCtx {
  return {
    terms: $<HTMLInputElement>('terms').value.trim(),
    translationTerms: $<HTMLTextAreaElement>('translationTerms').value.trim(),
    general: $<HTMLTextAreaElement>('general').value.trim(),
    text: $<HTMLTextAreaElement>('text').value.trim(),
  }
}

type View = 'home' | 'live' | 'detail'
let view: View = 'home'
const el: Record<string, HTMLElement> = {}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

function showView(v: View) {
  view = v
  for (const name of ['home', 'live', 'detail'] as View[]) el[name].hidden = name !== v
  window.scrollTo(0, 0)
  if (v === 'detail') { const sc = $('d-scroll'); if (sc) sc.scrollTop = 0 }
}

/**
 * 记录画面的外壳高度跟「键盘上方还剩多少」（visualViewport）走，内层容器自己滚。
 * iOS 上点进输入框弹出键盘之后，整页滚动会卡住拉不动（系统平移了整页，之后页面自己的滚动位置就乱了）——
 * hear 0.1.5 趟过的坑，这里同一做法
 */
let fitted = false
function fitViewport() {
  if (fitted) return
  fitted = true
  const vv = window.visualViewport
  const fit = () => {
    document.documentElement.style.setProperty('--vvh', `${Math.round(vv ? vv.height : window.innerHeight)}px`)
    if (vv && vv.offsetTop > 0 && view === 'detail') window.scrollTo(0, 0)
  }
  vv?.addEventListener('resize', fit)
  vv?.addEventListener('scroll', fit)
  window.addEventListener('resize', fit)
  fit()
}

/** 翻译目标语言的下拉选项（mountUi 里按当前设置生成）。列表上的翻译面板用 */
let langOptions = ''

/** 可重复调用（换语言时整个重画）；重画后回到首页 */
let handlers: UiHandlers | null = null
export function mountUi(settings: Settings, h: UiHandlers) {
  handlers = h
  const app = document.getElementById('app')!
  const sel = (v: string, cur: string) => (v === cur ? ' selected' : '')
  const chk = (b: boolean) => (b ? ' checked' : '')
  // 只写网址的文字，不做成链接、也不带 https://：商店审核会扫包里出现的网址，不在 network.whitelist 里的会被点名，
  // 而这个地址应用自己从不访问（只是告诉用户去哪儿申请 Key）。长按可以整段选中复制
  const keyLink = '<span class="url">console.soniox.com</span>'
  document.title = t('app.title')
  langOptions = LANGUAGES.map((l) => `<option value="${l.code}"${sel(l.code, settings.target || 'zh')}>${esc(l.name)} (${l.code})</option>`).join('')

  // 开关的一行：左边说明，右边开关
  const check = (id: string, on: boolean, label: string, dim: string) =>
    `<label class="check"><span class="what">${label}<small>${dim}</small></span><input id="${id}" class="sw" type="checkbox" role="switch"${chk(on)}/></label>`

  app.innerHTML = `
    <main id="home" class="panel">
      <header>
        <h1>${t('app.title')}</h1>
        <button id="open-settings" type="button" class="plain small">${t('settings')}</button>
      </header>
      <div id="status" class="status status-idle"></div>

      <details id="settings" class="settings"${settings.apiKey ? '' : ' open'}>
        <summary>${t('settings')}</summary>

        <div class="field">
          <label for="apiKey">Soniox API Key</label>
          <div class="key-wrap">
            <input id="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"
              placeholder="${t('apiKey.placeholder')}" value="${esc(settings.apiKey)}" />
            <button id="revealKey" type="button" class="plain">${t('show')}</button>
          </div>
          <p class="hint">${t('apiKey.hint', { link: keyLink })}</p>
        </div>
        <div class="group-title">${t('group.glasses')}</div>
        <div class="row">
          <div class="field">
            <label for="target">${t('target')}</label>
            <select id="target"><option value=""${sel('', settings.target)}>${t('target.none')}</option>${LANGUAGES.map((l) => `<option value="${l.code}"${sel(l.code, settings.target)}>${esc(l.name)} (${l.code})</option>`).join('')}</select>
          </div>
          <div class="field">
            <label for="mic">${t('mic')}</label>
            <select id="mic">
              <option value="glasses"${sel('glasses', settings.mic)}>${t('mic.glasses')}</option>
              <option value="phone"${sel('phone', settings.mic)}>${t('mic.phone')}</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="hints">${t('hints')}</label>
          <input id="hints" type="text" autocapitalize="off" spellcheck="false" placeholder="ja, zh" value="${esc(settings.hints)}" />
          <p class="hint">${t('hints.hint')}</p>
        </div>
        ${check('showSrc', settings.showSrc, t('showSrc'), t('showSrc.dim'))}
        ${check('speakerLabels', settings.speakerLabels, t('speakerLabels'), t('speakerLabels.dim'))}
        ${check('compact', settings.compact, t('compact'), t('compact.dim'))}
        <div class="field" style="margin-top:8px">
          <label for="lang">${t('lang')}</label>
          <select id="lang"><option value="auto"${sel('auto', settings.lang)}>${t('lang.auto')}</option>${LANGS.map((l) => `<option value="${l}"${sel(l, settings.lang)}>${LANG_NAMES[l]}</option>`).join('')}</select>
        </div>

        ${isAndroid() ? `<div class="group-title">${t('companion.title')}</div>
        <p class="hint">${t('companion.hint')}</p>` : ''}

        <div class="group-title">${t('ai.title')}</div>
        <p class="hint">${t('ai.hint')}</p>
        <div class="field">
          <label for="aiProvider">${t('ai.provider')}</label>
          <select id="aiProvider">
            <option value="anthropic"${sel('anthropic', settings.aiProvider)}>Claude (Anthropic)</option>
            <option value="openai"${sel('openai', settings.aiProvider)}>OpenAI</option>
          </select>
        </div>
        ${aiKeyField('anthropic', 'Claude API Key', settings.claudeKey, settings.claudeModel, settings.claudeModels)}
        ${aiKeyField('openai', 'OpenAI API Key', settings.openaiKey, settings.openaiModel, settings.openaiModels)}

        <div class="actions">
          <button id="save" type="button" class="go">${t('save')}</button>
          <span id="saved" class="saved"></span>
        </div>
        <p class="hint">${t('storage.hint')}</p>
      </details>

      <section class="start">
        <input id="title" type="text" placeholder="${t('title.placeholder')}" />
        <details id="ctx" class="ctx">
          <summary>${t('ctx.summary')}</summary>
          <div class="field">
            <label for="terms">${t('terms')}</label>
            <input id="terms" type="text" autocapitalize="off" spellcheck="false"
              placeholder="${t('terms.placeholder')}" value="${esc(settings.terms)}" />
            <p class="hint">${t('terms.hint')}</p>
          </div>
          <div class="field">
            <label for="translationTerms">${t('tt')}</label>
            <textarea id="translationTerms" rows="3" autocapitalize="off" spellcheck="false"
              placeholder="${t('tt.placeholder').split('\n').join('&#10;')}">${esc(settings.translationTerms)}</textarea>
            <p class="hint">${t('tt.hint')}</p>
          </div>
          <div class="field">
            <label for="general">${t('general')}</label>
            <textarea id="general" rows="3" autocapitalize="off" spellcheck="false"
              placeholder="${t('general.placeholder').split('\n').join('&#10;')}">${esc(settings.general)}</textarea>
            <p class="hint">${t('general.hint')}</p>
          </div>
          <div class="field">
            <label for="text">${t('text')}</label>
            <textarea id="text" rows="3" placeholder="${t('text.placeholder')}">${esc(settings.text)}</textarea>
            <p class="hint">${t('text.hint')}</p>
          </div>
        </details>
        ${check('recOnly', settings.recordOnly, t('recOnly'), t('recOnly.dim'))}
        <button id="rec" type="button" class="go wide">${t('rec.start')}</button>
        <p id="note" class="hint">${t('rec.note')}</p>
      </section>

      <section id="meetings" class="meetings"></section>

      <footer>${t('footer.glasses')}<br><span class="dim" style="font-size:11px">v${esc(String(__APP_VERSION__))} · ${t('footer.storage')} ${esc(location.origin)}</span></footer>
    </main>

    <main id="live" class="panel live" hidden>
      <div id="live-title" class="live-ttl">${t('meeting')}</div>
      <div class="clock"><span class="sq"></span><span id="clock" class="t">00:00</span></div>
      <div class="live-sub"><span id="status2" class="status status-rec"></span><span id="recinfo"></span></div>
      <p id="note2" class="hint"></p>
      <!-- 头部（标题、计时、状态）固定，只有这一截自己滚；和记录画面同一做法 -->
      <div id="l-scroll" class="d-scroll">
        <section id="ai-live-box" class="ai-box" hidden><div class="who" id="ai-live-info"></div><div class="ai-text" id="ai-live-text"></div></section>
        <div id="list" class="flow"></div>
      </div>
      <div class="bottom-bar">
        <button id="pause" type="button" class="soft"><span class="ico">${ICO_PAUSE}</span><span class="lbl">${t('pause')}</span></button>
        <button id="ai-live" type="button" class="soft"><span class="lbl">${t('ai.btn')}</span></button>
        <button id="photo" type="button" class="soft"><span class="lbl">${t('photo')}</span></button>
        <input id="photoFile" type="file" accept="image/*" hidden />
        <button id="stop" type="button" class="danger"><span class="ico">${ICO_STOP}</span><span class="lbl">${t('stop')}</span></button>
      </div>
    </main>

    <main id="detail" class="panel live" hidden>
      <button id="back" type="button" class="back">${t('meetings')}</button>
      <h1 id="detail-title">${t('meeting')}</h1>
      <div id="detail-info" class="d-meta"></div>
      <div class="d-acts">
        <button id="d-txt" type="button" class="plain small">${t('btn.txt')}</button>
        <button id="d-copy" type="button" class="plain small">${t('btn.copy')}</button>
        <button id="d-audio" type="button" class="plain small">${t('btn.audio')}</button>
        <button id="d-more" type="button" class="plain small">${t('more')}</button>
      </div>
      <!-- 「更多」：精修、翻译。原先这两样挂在列表的每一行上。
           两行同一个形状：左边「是什么」（说明／语言），右边按钮，按钮在同一列里等宽对齐
           （原先第一行孤零零一个按钮、第二行下拉加按钮，用户说不好看） -->
      <div id="d-panel" class="more" hidden>
        <p class="hint">${t('refine.desc')}</p>
        <button id="d-refine" type="button" class="plain small">${t('btn.refine')}</button>
        <select id="d-lang">${langOptions}</select>
        <button id="d-tr" type="button" class="plain small">${t('tr.btn')}</button>
        <p class="hint wide">${t('tr.hint')}</p>
      </div>
      <div id="ver" class="seg" hidden>
        <button id="v-refined" type="button">${t('ver.refined')}</button>
        <button id="v-draft" type="button">${t('ver.draft')}</button>
      </div>
      <p id="note3" class="hint"></p>
      <!-- 头部（返回、标题、按钮、版本切换）固定，只有这一截自己滚（用户要求）。做法照 hear：外壳高度跟 visualViewport，内层滚 -->
      <div id="d-scroll" class="d-scroll">
        <div id="detail-list" class="record"></div>
        <div class="d-tail"></div>
      </div>
      <div id="player-bar" class="bottom-bar">
        <button id="fake-player" type="button" class="fake-player"><span class="ico">${ICO_PLAY}</span><span id="fake-time">0:00</span><span class="fake-track"></span></button>
        <audio id="player" controls preload="metadata" hidden></audio>
      </div>
    </main>

    <div id="lightbox" class="lightbox" hidden>
      <div class="lb-head"><span id="lb-time"></span><button id="lb-share" type="button" class="plain small">${t('photo.share')}</button><button id="lb-close" type="button" class="plain small">${t('photo.close')}</button></div>
      <img id="lb-img" alt="" />
      <input id="lb-cap" type="text" placeholder="${t('photo.caption')}" autocapitalize="sentences" />
    </div>`

  for (const id of ['home', 'live', 'detail', 'status', 'status2', 'live-title', 'recinfo', 'note', 'note2', 'note3',
    'list', 'meetings', 'detail-title', 'detail-info', 'detail-list', 'pause', 'title', 'clock']) el[id] = $(id)
  view = 'home'
  const titleEl = el.title as HTMLInputElement

  $<HTMLButtonElement>('rec').onclick = () => h.onStart(titleEl.value.trim(), readCtx(), $<HTMLInputElement>('recOnly').checked)
  $<HTMLButtonElement>('pause').onclick = () => h.onPause()
  $<HTMLButtonElement>('stop').onclick = () => h.onStop()
  // 会中拍照：走系统的文件选择（iOS 给「拍照／相册」选单），不用 SDK 的相机接口（那要多申请权限）
  const photoFile = $<HTMLInputElement>('photoFile')
  $<HTMLButtonElement>('photo').onclick = () => photoFile.click()
  photoFile.onchange = () => { const f = photoFile.files?.[0]; photoFile.value = ''; if (f) h.onPhoto(f) }
  // 点小图放大看
  el.list.addEventListener('click', (e) => {
    const th = (e.target as HTMLElement).closest<HTMLElement>('img.ph-thumb')
    if (th && livePhotosId) openLightbox(livePhotosId, Number(th.dataset.seq))
  })
  $<HTMLButtonElement>('lb-close').onclick = () => closeLightbox()
  $<HTMLButtonElement>('lb-share').onclick = () => { if (lightboxOf) h.onSharePhoto(lightboxOf.id, lightboxOf.seq) }
  $<HTMLInputElement>('lb-cap').addEventListener('change', () => { if (lightboxOf) h.onPhotoCaption(lightboxOf.id, lightboxOf.seq, $<HTMLInputElement>('lb-cap').value.trim()) })
  $<HTMLButtonElement>('back').onclick = () => { resetPlayer(false); showView('home') }
  $<HTMLButtonElement>('fake-player').onclick = () => loadAudio()
  $<HTMLAudioElement>('player').onerror = () => h.onPlay('')   // 空 id＝播放器报错，让 main 出提示
  // 每段的「▶ 时间」按钮：从这段发言开始播
  el['detail-list'].addEventListener('click', (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>('button.play-from')
    if (hit) { e.stopPropagation(); seekTo(Number(hit.dataset.t)); return }
    const th = (e.target as HTMLElement).closest<HTMLElement>('img.ph-thumb')
    if (th && detailState) { openLightbox(detailState.m.id, Number(th.dataset.seq)); return }
    const act = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]')?.dataset.act
    if (act === 'bare-refine' && detailState) doRefine(detailState.m)
    else if (act === 'bare-tr') { morePanel(true); $<HTMLSelectElement>('d-lang').focus() }
  })
  // 正在播哪一段：高亮它（最后一个起点不晚于当前播放位置的段）
  $<HTMLAudioElement>('player').ontimeupdate = (e) => {
    const now = (e.currentTarget as HTMLAudioElement).currentTime * 1000
    let cur: HTMLElement | null = null
    for (const u of el['detail-list'].querySelectorAll<HTMLElement>('.utt[data-t]')) {
      if (Number(u.dataset.t) <= now + 200) cur = u; else break
    }
    const old = el['detail-list'].querySelector('.utt.playing')
    if (old !== cur) { old?.classList.remove('playing'); cur?.classList.add('playing') }
    // 段内逐句亮：当前段里最后一个起点不晚于播放位置的句子
    let sent: HTMLElement | null = null
    if (cur) for (const s of cur.querySelectorAll<HTMLElement>('.sent')) {
      if (Number(s.dataset.t) <= now + 200) sent = s; else break
    }
    const oldSent = el['detail-list'].querySelector('.sent.now')
    if (oldSent !== sent) { oldSent?.classList.remove('now'); sent?.classList.add('now') }
  }
  $<HTMLButtonElement>('v-refined').onclick = () => renderDetail(false)
  $<HTMLButtonElement>('v-draft').onclick = () => renderDetail(true)
  $<HTMLButtonElement>('d-txt').onclick = () => { if (detailState) h.onExportDocx(detailState.m.id) }
  $<HTMLButtonElement>('d-copy').onclick = () => { if (detailState) h.onCopyText(detailState.m.id) }
  $<HTMLButtonElement>('d-audio').onclick = () => { if (detailState) h.onExport(detailState.m.id) }
  $<HTMLButtonElement>('d-more').onclick = () => morePanel($('d-panel').hidden)
  $<HTMLButtonElement>('d-refine').onclick = () => { if (detailState) doRefine(detailState.m) }
  $<HTMLButtonElement>('d-tr').onclick = () => { if (detailState) doTranslate(detailState.m, $<HTMLSelectElement>('d-lang').value) }
  // 设置平时收着，点右上角的按钮展开／收起（<details> 自己的标题行藏掉了）
  $<HTMLButtonElement>('open-settings').onclick = () => {
    const d = $<HTMLDetailsElement>('settings')
    d.open = !d.open
  }

  bindRename(el.list, 'live', h)
  bindRename(el['detail-list'], 'detail', h)

  bindSwipe(el.meetings)
  el.meetings.onclick = (e) => {
    if (swiping) { swiping = false; return }   // 刚滑完的那一下不当点击
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]')
    if (!b) {
      // 点会议名那一块：进记录画面。有哪一项正滑开着（露出垃圾桶），这一下只负责收回
      const anyOpen = !!el.meetings.querySelector('.meeting.open')
      closeAll(el.meetings)
      const tap = (e.target as HTMLElement).closest<HTMLElement>('.m-tap')
      if (!anyOpen && tap?.dataset.open) h.onOpen(tap.dataset.open)
      return
    }
    const id = b.dataset.id!
    // 已经出过精修版的再点「精修」、已经翻译过的再点「翻译」：都会再提交一次（再计费）并盖掉现在的文字，先问一句。
    // 翻译过的一定精修过（翻译就是带目标语言的精修），所以翻译过的记录两个按钮都会问
    const m = listed.get(id)
    if (b.dataset.act === 'refine') doRefine(m, id)
    else if (b.dataset.act === 'retitle') {
      closeAll(el.meetings)
      void askText(t('retitle'), m?.title ?? '').then((v) => { if (v && v !== m?.title) h.onRetitle(id, v) })
    }
    else if (b.dataset.act === 'delete') void ask(t('confirm.delete'), t('delete'), true).then((ok) => {
      if (!ok) return
      deleting.add(id)
      redrawMeetings()
      // 成功的话 main 已经刷过列表、这一行没了；失败的话这一行还在，把「正在删除…」撤掉
      void h.onDelete(id).finally(() => { deleting.delete(id); redrawMeetings() })
    })
  }

  const apiKey = $<HTMLInputElement>('apiKey')
  const reveal = $<HTMLButtonElement>('revealKey')
  reveal.onclick = () => {
    const show = apiKey.type === 'password'
    apiKey.type = show ? 'text' : 'password'
    reveal.textContent = t(show ? 'hide' : 'show')
  }
  for (const p of ['anthropic', 'openai'] as AiProvider[]) {
    $<HTMLInputElement>('key-' + p).addEventListener('change', () => void refreshModels(p))
    // 粘贴／输入停手 0.8 秒也查：手机上填完直接点保存，change 来得太晚
    let keyTimer = 0
    $<HTMLInputElement>('key-' + p).addEventListener('input', () => { clearTimeout(keyTimer); keyTimer = window.setTimeout(() => void refreshModels(p), 800) })
    const rv = $<HTMLButtonElement>('reveal-' + p)
    rv.onclick = () => {
      const inp = $<HTMLInputElement>('key-' + p)
      const show = inp.type === 'password'
      inp.type = show ? 'text' : 'password'
      rv.textContent = t(show ? 'hide' : 'show')
    }
  }
  const showProvider = () => {
    const p = $<HTMLSelectElement>('aiProvider').value
    for (const q of ['anthropic', 'openai']) $('ai-' + q).hidden = q !== p
  }
  const refreshShown = () => { const v = $<HTMLSelectElement>('aiProvider').value; if (isProvider(v)) void refreshModels(v) }
  $<HTMLSelectElement>('aiProvider').onchange = () => { showProvider(); refreshShown() }
  showProvider()
  // 设置展开时用 Key 问一遍「现在能用哪些模型」（和 hear 同一做法）；已经展开着（没填 Soniox Key）就立刻问
  $<HTMLDetailsElement>('settings').addEventListener('toggle', (e) => { if ((e.currentTarget as HTMLDetailsElement).open) refreshShown() })
  if ($<HTMLDetailsElement>('settings').open) refreshShown()
  $<HTMLButtonElement>('ai-live').onclick = () => h.onExtract()
  const details = $<HTMLDetailsElement>('settings')
  const saved = $('saved')
  $<HTMLButtonElement>('save').onclick = () => {
    const next: Settings = {
      lang: $<HTMLSelectElement>('lang').value,
      apiKey: apiKey.value.trim(),
      ...readCtx(),   // 会议背景四项也顺手存成下次的默认值
      target: (() => { const v = $<HTMLSelectElement>('target').value; return v === '' || LANG_CODES.has(v) ? v : 'zh' })(),
      hints: parseHints($<HTMLInputElement>('hints').value).join(', '),
      mic: $<HTMLSelectElement>('mic').value === 'glasses' ? 'glasses' : 'phone',
      showSrc: $<HTMLInputElement>('showSrc').checked,
      speakerLabels: $<HTMLInputElement>('speakerLabels').checked,
      compact: $<HTMLInputElement>('compact').checked,
      recordOnly: $<HTMLInputElement>('recOnly').checked,
      // 这个开关只在 Android 上画出来
      aiProvider: (() => { const v = $<HTMLSelectElement>('aiProvider').value; return isProvider(v) ? v : 'anthropic' })(),
      claudeKey: $<HTMLInputElement>('key-anthropic').value.trim(),
      claudeModel: pickedModel('anthropic'),
      openaiKey: $<HTMLInputElement>('key-openai').value.trim(),
      openaiModel: pickedModel('openai'),
      ...(aiModels.anthropic ? { claudeModels: aiModels.anthropic } : {}),
      ...(aiModels.openai ? { openaiModels: aiModels.openai } : {}),
    }
    saved.textContent = t('saved')
    setTimeout(() => { saved.textContent = '' }, 2000)
    if (next.apiKey) details.open = false
    h.onSave(next)
  }
  injectStyles()
  fitViewport()
}

/** 设置里一家 AI 的 Key + 模型。两家都画出来，选了哪家才显示哪家（showProvider） */
function aiKeyField(p: AiProvider, label: string, key: string, model: string, cached?: AiModelInfo[]): string {
  const list = modelChoices(p, cached ?? [])
  const cur = pickModel(p, list, model)
  const opts = list.map((m) => `<option value="${esc(m.id)}"${m.id === cur ? ' selected' : ''}>${esc(m.name)}</option>`).join('')
  return `<div id="ai-${p}" hidden>
        <div class="field">
          <label for="key-${p}">${label}</label>
          <div class="key-wrap">
            <input id="key-${p}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(key)}" />
            <button id="reveal-${p}" type="button" class="plain">${t('show')}</button>
          </div>
        </div>
        <div class="field">
          <label for="model-${p}">${t('ai.model')}</label>
          <select id="model-${p}">${opts}</select>
        </div>
      </div>`
}

/** 各家用 Key 查到的模型列表（保存时一起存，下次打开设置先显示它） */
const aiModels: Partial<Record<AiProvider, AiModelInfo[]>> = {}
const modelsFor: Partial<Record<AiProvider, string>> = {}
function pickedModel(p: AiProvider): string {
  return pickModel(p, modelChoices(p, aiModels[p] ?? []), $<HTMLSelectElement>('model-' + p)?.value ?? '')
}
// 查到了就换掉下拉框里的选项（正在选的那个保持选中）；查不到（没填 Key、没网、被拦）就保持原样，不打扰
async function refreshModels(p: AiProvider) {
  const key = ($<HTMLInputElement>('key-' + p)?.value ?? '').trim()
  if (!key || key === modelsFor[p]) return
  const found = await listModels(p, key)
  if (!found.length) return
  modelsFor[p] = key
  aiModels[p] = found
  fillModels(p, found, $<HTMLSelectElement>('model-' + p)?.value ?? '')
}

/** 把下拉框换成这份列表。want＝想选中的；还在列表里就保持，不在了（被官方标了停用）就落到默认的 */
function fillModels(p: AiProvider, found: AiModelInfo[], want: string) {
  const box = $<HTMLSelectElement>('model-' + p)
  if (!box) return
  const list = modelChoices(p, found)
  const picked = pickModel(p, list, want)
  box.textContent = ''
  for (const m of list) {
    const o = document.createElement('option')
    o.value = m.id
    o.textContent = m.name
    o.selected = m.id === picked
    box.appendChild(o)
  }
}

/**
 * main 在启动时后台查到模型列表后调（设置没展开过也先把下拉框换好）：记下列表（保存时一起存），
 * key＝查的时候用的那把 Key（同一把 Key 展开设置时就不再重复查）
 */
export function setModelList(p: AiProvider, key: string, found: AiModelInfo[], picked: string) {
  modelsFor[p] = key
  aiModels[p] = found
  fillModels(p, found, picked)
}

/**
 * 抓要点的结果框（录音画面在逐字稿上方，记录画面在记录上方）。text 为 null＝收起。
 * info：上面那行小字（思考中／回答中／模型和秒数／出错）
 */
export function setAi(scope: 'live', text: string | null, info = '') {
  const box = $('ai-' + scope + '-box')
  if (!box) return
  box.hidden = text === null
  if (text === null) return
  const tx = $('ai-' + scope + '-text')
  if (tx.textContent !== text) tx.textContent = text
  $('ai-' + scope + '-info').textContent = info || t('ai.who')
}

export function setStatus(kind: Status, detail = '') {
  if (!el.status) return
  for (const e of [el.status, el.status2]) {
    e.className = `status status-${kind}`
    e.textContent = ''
    for (const part of [t('status.' + kind), detail]) {
      if (!part) continue
      const span = document.createElement('span')
      span.textContent = part
      e.appendChild(span)
    }
  }
}

/** 精修（再做一次要先问：会再计费，并盖掉现在的文字）。列表上的「下一步」和记录画面的「更多」都走这里 */
function doRefine(m: Meeting | undefined, id = m?.id ?? '') {
  const h = handlers
  if (!h || !id) return
  // 没 Key 的话先说没 Key，别让人确认完了才知道做不了
  if (!h.hasKey()) { toast(t('refine.noKey'), 'warn'); return }
  if (m?.refined || m?.translated) void ask(t('confirm.refineAgain'), t('confirm.ok')).then((ok) => { if (ok) h.onRefine(id) })
  else h.onRefine(id)
}
/** 翻译＝用目标语言把录音重新转写一遍。翻译过的再翻要先问 */
function doTranslate(m: Meeting, target: string) {
  const h = handlers
  if (!h) return
  if (!h.hasKey()) { toast(t('tr.noKey'), 'warn'); return }
  const go = () => { morePanel(false); h.onTranslate(m.id, target) }
  if (m.translated) void ask(t('confirm.translateAgain'), t('confirm.ok')).then((ok) => { if (ok) go() })
  else go()
}
/** 记录画面的「更多」面板开／关 */
function morePanel(open: boolean) {
  $('d-panel').hidden = !open
  $('d-more').classList.toggle('on', open)
}

/** 录音状态 → 切画面：idle 回首页（看记录时不动），recording/paused 进会议画面 */
export function setRecording(state: RecState, elapsedMs: number, bytes: number, title = '', extra = '') {
  if (!el.home) return
  const live = state !== 'idle'
  if (live && view !== 'live') showView('live')
  if (!live && view === 'live') showView('home')
  if (live) {
    el['live-title'].textContent = title || t('meeting')
    el.pause.innerHTML = `<span class="ico">${state === 'paused' ? ICO_PLAY : ICO_PAUSE}</span><span class="lbl">${t(state === 'paused' ? 'resume' : 'pause')}</span>`
    el.clock.textContent = mmss(elapsedMs)
    el.recinfo.textContent = `${mb(bytes)}${extra ? ' · ' + extra : ''}`
    el.live.classList.toggle('paused', state === 'paused')
  }
}

/**
 * 底部浮出的提示条：导出/复制这类一次性结果用它，不挤在「开始录音」下面。
 * 可带一个按钮（比如压完音频后的「分享」—— 分享必须由用户点击触发）。
 * 没有按钮的提示 4 秒后自己消失；带按钮的留着，直到点了或被下一条顶掉。
 */
let toastTimer: ReturnType<typeof setTimeout> | null = null
export function toast(text: string, kind: 'hint' | 'warn' = 'hint', action?: { label: string; onClick: () => void }) {
  let box = document.getElementById('toast')
  if (!box) { box = document.createElement('div'); box.id = 'toast'; document.body.appendChild(box) }
  box.className = `toast ${kind}${document.querySelector('main.live:not([hidden])') ? ' above-bar' : ''}`
  box.innerHTML = `<span></span>${action ? '<button type="button" class="primary small"></button>' : ''}`
  box.querySelector('span')!.textContent = text
  if (action) {
    const b = box.querySelector<HTMLButtonElement>('button')!
    b.textContent = action.label
    b.onclick = () => { hideToast(); action.onClick() }
  }
  box.hidden = false
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null }
  if (!action) toastTimer = setTimeout(hideToast, Math.max(4000, text.length * 60))   // 长提示（Android 改复制那句）4 秒读不完
}

/**
 * 确认框（自己画的，不用系统的 confirm()：那个弹窗带着宿主页面的地址栏样式，和界面不搭，文字也排不了版）。
 * 挂在 body 上而不是 #app 里 —— #app 换语言时会整个重画。点「取消」或点框外＝否。
 * danger：确定按钮用红色（删除）
 */
export function ask(text: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    document.getElementById('ask')?.remove()
    const box = document.createElement('div')
    box.id = 'ask'
    box.className = 'ask'
    box.innerHTML = `<div class="ask-card" role="dialog" aria-modal="true">
        <p></p>
        <div class="ask-btns">
          <button type="button" class="ghost" data-ok="0">${t('cancel')}</button>
          <button type="button" class="${danger ? 'danger' : 'primary'}" data-ok="1"></button>
        </div>
      </div>`
    box.querySelector('p')!.textContent = text
    box.querySelector<HTMLElement>('[data-ok="1"]')!.textContent = okLabel
    box.onclick = (e) => {
      const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-ok]')
      if (!hit && e.target !== box) return   // 点在卡片上的空白处：不关
      box.remove()
      resolve(hit?.dataset.ok === '1')
    }
    document.body.appendChild(box)
  })
}

/**
 * 输入框版的确认框：改会议名称用。回车＝保存。取消、点框外、或保存时是空的，都返回 null（＝不改）。
 * 和 ask() 共用一个 #ask，同一时间只会有一个
 */
export function askText(label: string, value: string): Promise<string | null> {
  return new Promise((resolve) => {
    document.getElementById('ask')?.remove()
    const box = document.createElement('div')
    box.id = 'ask'
    box.className = 'ask'
    box.innerHTML = `<div class="ask-card" role="dialog" aria-modal="true">
        <label for="ask-input"></label>
        <input id="ask-input" type="text" autocomplete="off" />
        <div class="ask-btns">
          <button type="button" class="ghost" data-ok="0">${t('cancel')}</button>
          <button type="button" class="primary" data-ok="1">${t('save')}</button>
        </div>
      </div>`
    box.querySelector('label')!.textContent = label
    const input = box.querySelector('input')!
    input.value = value
    const done = (ok: boolean) => { box.remove(); resolve(ok ? input.value.trim() || null : null) }
    input.onkeydown = (e) => { if (e.key === 'Enter') done(true) }
    box.onclick = (e) => {
      const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-ok]')
      if (!hit && e.target !== box) return
      done(hit?.dataset.ok === '1')
    }
    document.body.appendChild(box)
    input.focus()
    input.select()
  })
}

export function hideToast() {
  const box = document.getElementById('toast')
  if (box) box.hidden = true
}

export function setNote(text: string, kind: 'hint' | 'warn' = 'hint') {
  if (!el.note) return
  for (const e of [el.note, el.note2, el.note3]) {
    e.textContent = text
    e.className = kind === 'warn' ? 'hint warn' : 'hint'
  }
}

/** 列表上现在画着的会议（点按钮时要查它精修／翻译过没有） */
let listed = new Map<string, Meeting>()
/** 正在删的会议：一小时的会议有六十多段音频要一段段清，要等几秒，这期间那一行变灰、标「正在删除…」、点不了 */
const deleting = new Set<string>()
let lastMeetings: { list: Meeting[]; currentId: string | null } | null = null
function redrawMeetings() { if (lastMeetings) setMeetings(lastMeetings.list, lastMeetings.currentId) }

export function setMeetings(list: Meeting[], currentId: string | null) {
  if (!el.meetings) return
  lastMeetings = { list, currentId }
  listed = new Map(list.map((m) => [m.id, m]))
  if (!list.length) { el.meetings.innerHTML = `<div class="dim empty">${t('list.empty')}</div>`; return }
  const lang = document.documentElement.lang || 'zh'
  // 一场一块：浅一档的底、块之间留空，左边一块日历牌（基本一天一场会，日子是找会议时最先看的）
  el.meetings.innerHTML = `<div class="m-count">${t('list.count', { n: list.length })}</div>` + list.map((m) => {
    const live = m.id === currentId
    const going = deleting.has(m.id)
    const d = new Date(m.startedAt)
    // 只录音、还没出过文字。0.2.x 里这种会议点不进去；现在能进，里面告诉你缺什么、点哪个补上
    const bare = !!m.recordOnly && !m.refined
    const noOpen = live || going
    // 一句话的状态：开始时刻、多长、做到哪一步。要注意的（进行中、没正常结束、正在删）用红色
    const parts: string[] = [
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      t('dur.min', { n: Math.max(1, Math.round(m.durationMs / 60000)) }),
      ...(m.sessions > 1 ? [t('list.sessions', { n: m.sessions - 1 })] : []),
    ]
    if (going) parts.push(`<span class="bad">${t('tag.deleting')}</span>`)
    if (live) parts.push(`<span class="bad">${t('tag.live')}</span>`)
    else if (m.status === 'recording') parts.push(`<span class="bad">${t('tag.unfinished')}</span>`)
    if (!m.audioSegments) parts.push(t('list.noAudio'))
    if (m.refined) parts.push(t('tag.refined'))
    else if (m.recordOnly) parts.push(t('tag.recOnly'))
    else if (!live) parts.push(t('ver.draft'))
    if (m.translated) parts.push(t('tag.translated'))
    // 「下一步」：还没精修的给一个入口（只有录音的叫「转成文字」）。导出、翻译进到这场会议里做
    const next = live || going || m.refined || m.status !== 'done' ? ''
      : `<button type="button" class="next" data-act="refine" data-id="${m.id}">${t(bare ? 'next.toText' : 'btn.refine')}</button>`
    const dis = live || going ? ' disabled' : ''
    return `<div class="meeting${going ? ' deleting' : ''}" data-id="${m.id}">
      <button type="button" class="m-edit" data-act="retitle" data-id="${m.id}"${dis} title="${t('retitle')}" aria-label="${t('retitle')}">${PENCIL}</button>
      <button type="button" class="m-delete" data-act="delete" data-id="${m.id}"${dis} title="${t('delete')}" aria-label="${t('delete')}">${TRASH}</button>
      <div class="m-inner">
        <div class="m-tap${noOpen ? ' off' : ''}" data-open="${noOpen ? '' : m.id}">
          <div class="m-date"><b class="t">${d.getDate()}</b><small>${esc(d.toLocaleDateString(lang, { month: 'short' }))} ${esc(d.toLocaleDateString(lang, { weekday: 'short' }))}</small></div>
          <div class="m-text">
            <div class="m-head">${esc(m.title)}</div>
            <div class="m-meta">${parts.join(t('sep'))}</div>
          </div>
          ${next || (noOpen ? '' : '<span class="m-chev"></span>')}
        </div>
      </div>
    </div>`
  }).join('')
}

/**
 * 列表项左滑露出「删除」（iOS 式）。只认横向拖动，竖向滚动不受影响。
 * 一次只开一项；点别处或点任何按钮都收回。
 */
// 图标（内联 SVG，不依赖字体）
const ICO_PAUSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
const ICO_PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>'
const ICO_STOP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>'
// 垃圾桶图标（内联 SVG，不依赖字体）
const TRASH = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>'
// 铅笔图标（改会议名称）
const PENCIL = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>'
let swiping = false
/** 左滑露出的宽度：两个 44px 的圆按钮（改名、删除）+ 间距。和 CSS 里 .meeting.open .m-inner 的位移是同一个数 */
const OPEN_PX = 116
function closeAll(container: HTMLElement, except?: HTMLElement) {
  for (const m of container.querySelectorAll<HTMLElement>('.meeting.open')) if (m !== except) m.classList.remove('open')
}
function bindSwipe(container: HTMLElement) {
  let item: HTMLElement | null = null
  let inner: HTMLElement | null = null
  let x0 = 0, y0 = 0, dx = 0, drag = false, wasOpen = false
  container.addEventListener('pointerdown', (e) => {
    item = (e.target as HTMLElement).closest<HTMLElement>('.meeting')
    if (!item) return
    inner = item.querySelector<HTMLElement>('.m-inner')
    x0 = e.clientX; y0 = e.clientY; dx = 0; drag = false
    wasOpen = item.classList.contains('open')
  })
  container.addEventListener('pointermove', (e) => {
    if (!item || !inner) return
    const mx = e.clientX - x0, my = e.clientY - y0
    if (!drag) {
      if (Math.abs(mx) < 8) return
      if (Math.abs(my) > Math.abs(mx)) { item = null; return }   // 竖向：交给滚动
      drag = true
      swiping = true
      container.setPointerCapture?.(e.pointerId)
      closeAll(container, item)
    }
    dx = Math.max(-OPEN_PX, Math.min(0, mx + (wasOpen ? -OPEN_PX : 0)))
    inner.style.transition = 'none'
    inner.style.transform = `translateX(${dx}px)`
  })
  const end = () => {
    if (!item || !inner) { item = null; return }
    inner.style.transition = ''
    inner.style.transform = ''
    if (drag) item.classList.toggle('open', dx < -OPEN_PX / 2)
    item = null; inner = null
    setTimeout(() => { swiping = false }, 0)
  }
  container.addEventListener('pointerup', end)
  container.addEventListener('pointercancel', end)
}

/** 点「人物N」就地改名：换成输入框 + 保存/取消，保存后交给 onRename */
function bindRename(container: HTMLElement, scope: 'live' | 'detail', h: UiHandlers) {
  container.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('b.spk')
    if (!b || b.querySelector('input')) return
    const spk = b.dataset.spk!
    const old = b.dataset.name ?? ''
    b.innerHTML = `<input class="spk-in" type="text" value="${esc(old)}" placeholder="${t('rename.placeholder')}" autocapitalize="off" />`
      + `<button type="button" class="ghost tiny" data-ok>${t('save')}</button><button type="button" class="ghost tiny" data-cancel>${t('cancel')}</button>`
    const input = b.querySelector<HTMLInputElement>('input')!
    input.focus()
    const finish = (save: boolean) => {
      const name = input.value.trim()
      // 先把输入框换回标签：setTranscript 看到还有输入框会跳过重画，不换回去列表就再也不刷新了（实测卡住）
      b.textContent = save && name ? name : (b.dataset.label ?? '')
      if (save) {
        b.dataset.name = name
        h.onRename(scope, spk, name)
      }
    }
    b.querySelector<HTMLButtonElement>('[data-ok]')!.onclick = (ev) => { ev.stopPropagation(); finish(true) }
    b.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = (ev) => { ev.stopPropagation(); finish(false) }
    input.onkeydown = (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false) }
  }
}

/** 录音里的位置（记录画面才传）：段起点 + 句子级标记 */
type Timing = { startMs?: number; marks?: [number, number][] }

/** 原文按句子标记切成 span（data-t＝录音毫秒），播放时逐句高亮用。没有标记就是普通文本 */
function srcHtml(src0: string, marks0?: [number, number][]): string {
  // 0.2.0 及之前存下来的标记把小数点也当成了句末（「16.」｜「3」）。显示时把这种标记滤掉：
  // 标记前一个字符是 . 、而且紧挨着标记的字不是空白 —— 真正的句末后面有空格
  const marks = marks0?.filter(([at], i) => i === 0 || !(src0[at - 1] === '.' && /\S/.test(src0[at] ?? '')))
  if (!marks?.length) return esc(src0.trimStart())
  let out = marks[0][0] > 0 ? esc(src0.slice(0, marks[0][0]).trimStart()) : ''
  marks.forEach(([at, ms], i) => {
    let seg = src0.slice(at, marks[i + 1]?.[0] ?? src0.length)
    if (!out) seg = seg.trimStart()   // token 常以空格开头，段首去掉
    out += `<span class="sent" data-t="${Math.round(ms)}">${esc(seg)}</span>`
  })
  return out
}

/**
 * tm.startMs：这段发言在录音里的起点。有它就在说话人旁边放一个「▶ 02:13」按钮，点了从这里开始播
 * （只按发言段跳，不按句子 —— 用户拍板）。tm.marks 只用来在播放时逐句高亮
 */
const uttHtml = (speaker: string, label: string, name: string, src0: string, dst0: string, nfSrc = '', nfDst = '', tm: Timing = {}) => {
  const src = src0.trimStart()
  const dst = dst0.trimStart()
  // 不翻译时只有原文：用主字号显示，别一行灰字
  const srcCls = dst || nfDst ? 'src' : 'dst'
  const startMs = tm.startMs
  const hasT = startMs !== undefined
  return `<div class="utt"${hasT ? ` data-t="${Math.round(startMs)}"` : ''}><div class="u-head">`
  + (hasT ? `<button type="button" class="play-from" data-t="${Math.round(startMs)}" title="${t('play.from')}" aria-label="${t('play.from')}">${mmss(startMs)}</button>` : '')
  + (label ? `<b class="spk" data-spk="${esc(speaker)}" data-label="${esc(label)}" data-name="${esc(name)}" title="${t('rename.title')}">${esc(label)}</b>` : '')
  + '</div>'
  + (src || nfSrc ? `<div class="${srcCls}">${srcHtml(src0, tm.marks)}<i>${esc(nfSrc)}</i></div>` : '')
  + (dst || nfDst ? `<div class="dst">${esc(dst)}<i>${esc(nfDst)}</i></div>` : '')
  + '</div>'
}

/** 正在录的这场会的照片（main 存好后给），和它属于哪场会 */
let livePhotos: MeetingPhoto[] = []
let livePhotosId = ''
export function setLivePhotos(meetingId: string, list: MeetingPhoto[]) { livePhotosId = meetingId; livePhotos = list }

/** 逐字稿里的一条照片标记：时刻 + 小图 + 标注。withPlay＝时刻做成「从这里播」的按钮（回看页才有录音可播） */
const photoHtml = (p: MeetingPhoto, withPlay: boolean) => {
  const at = Math.round(p.atMs)
  return `<div class="utt photo" data-t="${at}"><div class="u-head">`
    + (withPlay ? `<button type="button" class="play-from" data-t="${at}">${mmss(at)}</button>` : `<span class="t">${mmss(at)}</span>`)
    + `<b>${t('photo.mark')}</b>${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}</div>`
    + `<img class="ph-thumb" src="${p.thumb}" data-seq="${p.seq}" alt="" /></div>`
}

/** 把照片按时间点插进发言之间：每段发言前先放时间点不晚于它的照片，剩下的放最后 */
function interleave<T>(rows: T[], startOf: (r: T) => number | undefined, photos: MeetingPhoto[], row: (r: T) => string, photo: (p: MeetingPhoto) => string): string[] {
  const ps = [...photos].sort((a, b) => a.atMs - b.atMs)
  const out: string[] = []
  let i = 0
  for (const r of rows) {
    const at = startOf(r)
    if (at !== undefined) while (i < ps.length && ps[i].atMs <= at) out.push(photo(ps[i++]))
    out.push(row(r))
  }
  while (i < ps.length) out.push(photo(ps[i++]))
  return out
}

// ── 放大看一张照片 ──
let lightboxOf: { id: string; seq: number } | null = null
let lightboxUrl = ''
function openLightbox(meetingId: string, seq: number) {
  const list = meetingId === livePhotosId ? livePhotos : detailState?.m.id === meetingId ? detailState.photos : []
  const p = list.find((x) => x.seq === seq)
  if (!p || !handlers) return
  lightboxOf = { id: meetingId, seq }
  const img = $<HTMLImageElement>('lb-img')
  img.src = p.thumb   // 先用小图顶上，正图读出来再换
  $('lb-time').textContent = mmss(p.atMs)
  $<HTMLInputElement>('lb-cap').value = p.caption ?? ''
  $('lightbox').hidden = false
  void handlers.onPhotoFile(meetingId, seq).then((f) => {
    if (!f || lightboxOf?.id !== meetingId || lightboxOf.seq !== seq) return
    if (lightboxUrl) URL.revokeObjectURL(lightboxUrl)
    lightboxUrl = URL.createObjectURL(f)
    img.src = lightboxUrl
  })
}
function closeLightbox() {
  lightboxOf = null
  $('lightbox').hidden = true
  if (lightboxUrl) { URL.revokeObjectURL(lightboxUrl); lightboxUrl = '' }
}

let liveScrollH = 0
/** 录音画面里每一段当前渲染出来的 HTML，和新的逐段比，一样就不碰那个节点 */
const liveRows: string[] = []
export function setTranscript(tr: Transcript) {
  if (!el.list) return
  // 正在改名时别重画，否则输入框会被刷掉
  if (el.list.querySelector('input.spk-in')) return
  // 录音画面里滚的是整个页面（列表不限高）。更新前看用户是不是在底部附近，是就跟着滚到底；
  // 往上翻看旧内容时不打扰
  // 逐字稿在内层容器 #l-scroll 里滚（头部固定）。用户在底部附近就跟着滚到底；往上翻看旧内容时不打扰
  const sc = $('l-scroll')
  const follow = view === 'live' && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 160
  const row = (sp: string, src: string, dst: string, nfSrc = '', nfDst = '') =>
    uttHtml(sp, tr.label(sp), tr.names[sp] ?? '', src, dst, nfSrc, nfDst)
  // 照片按录音时间点插在发言之间（未定稿的那几段没有时间，照片都排在它们前面）
  const rows = interleave(tr.utterances, (u) => u.startMs, livePhotos, (u) => row(u.speaker, u.src, u.dst, u.nfSrc, u.nfDst), (p) => photoHtml(p, false))
    .concat(tr.pending.map((p) => row(p.speaker, '', '', p.src, p.dst)))
  // **只动变了的段**，不整个重写列表。原来每 300ms 把整个列表的 innerHTML 换一遍，列表越长重画的面积
  // 越大，iOS 来不及把底部新的一截渲染出来就先露出底色 —— 真机上表现为屏幕下部偶尔闪一块白。
  // 定稿的段不会再变，实际每次只替换最后一两个节点。
  const kids = el.list.children
  if (liveRows.length > kids.length) liveRows.length = kids.length   // 列表被别处清过（重新挂载）
  const tmp = document.createElement('div')
  rows.forEach((html, i) => {
    if (liveRows[i] === html) return
    tmp.innerHTML = html
    const node = tmp.firstElementChild!
    if (kids[i]) el.list.replaceChild(node, kids[i]); else el.list.appendChild(node)
    liveRows[i] = html
  })
  while (kids.length > rows.length) el.list.lastElementChild!.remove()
  liveRows.length = rows.length
  // 高度没变就不滚：每次都 scrollTo 也会触发一次重绘
  if (follow && sc.scrollHeight !== liveScrollH) { liveScrollH = sc.scrollHeight; sc.scrollTop = sc.scrollHeight }
}

/** 正在看的那场会议（精修后可切换看实时草稿作对比） */
let detailState: { m: Meeting; utts: SavedUtterance[]; names: Record<string, string>; label: (sp: string) => string; draft?: SavedUtterance[]; photos: MeetingPhoto[] } | null = null
let showingDraft = false

function renderDetail(draft: boolean) {
  if (!detailState) return
  const { m, utts, names, label } = detailState
  showingDraft = draft && !!detailState.draft
  const list = showingDraft ? detailState.draft! : utts
  // 精修过的有两版：精修版 / 实时草稿（二选一，一眼看得出现在看的是哪一版）
  $('ver').hidden = !detailState.draft
  $('v-refined').classList.toggle('on', !showingDraft)
  $('v-draft').classList.toggle('on', showingDraft)
  // 只录音、还没出过文字：没有文字可导，「更多」里的精修叫「转成文字」
  const bare = !!m.recordOnly && !m.refined
  $('d-txt').hidden = !list.length && !detailState.photos.length
  $('d-copy').hidden = !list.length
  $('d-audio').hidden = !m.audioSegments
  $('d-refine').textContent = t(bare ? 'next.toText' : m.refined ? 'btn.refineAgain' : 'btn.refine')
  const d = new Date(m.startedAt)
  const lang = document.documentElement.lang || 'zh'
  el['detail-info'].textContent = [
    `${d.toLocaleDateString(lang, { month: 'long', day: 'numeric' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    t('dur.min', { n: Math.max(1, Math.round(m.durationMs / 60000)) }),
    ...(list.length ? [t('detail.segs', { n: list.length })] : []),
  ].join(t('sep'))
  // 「点人物N可改名」只在能改名的时候提示（草稿对比时不能改）
  if (!el.note3.classList.contains('warn')) el.note3.textContent = showingDraft || !list.length ? '' : t('detail.renameTip')
  // 草稿的说话人编号是实时的那套，和精修版对不上，单独编号、不给改名
  const draftLabel = labelerLocal()
  const photos = detailState.photos
  el['detail-list'].innerHTML = list.length || photos.length
    ? interleave(list, (u) => u.startMs, photos, (u) => (showingDraft
      ? uttHtmlPlain(draftLabel(u.speaker), u.src, u.dst)
      : uttHtml(u.speaker, label(u.speaker), names[u.speaker] ?? '', u.src, u.dst, '', '', u)), (p) => photoHtml(p, m.audioSegments > 0)).join('')
    // 空的：只有录音的会议直接给出补上文字的办法；别的情况（没填 Key、字幕没连上）照旧说明
    : bare
      ? `<div class="bare"><p>${t('bare.lead')}</p><button type="button" class="go wide" data-act="bare-refine">${t('next.toText')}</button><button type="button" class="plain wide" data-act="bare-tr">${t('next.toTextTr')}</button></div>`
      : `<div class="dim">${t('detail.empty')}</div>`
}

function labelerLocal() {
  const no = new Map<string, number>()
  return (sp: string) => { let n = no.get(sp); if (n === undefined) { n = no.size + 1; no.set(sp, n) } return person(n) }
}

const uttHtmlPlain = (label: string, src: string, dst: string) =>
  `<div class="utt"><div class="u-head"><b>${esc(label)}</b></div>`
  + (src ? `<div class="${dst ? 'src' : 'dst'}">${esc(src.trimStart())}</div>` : '')
  + (dst ? `<div class="dst">${esc(dst.trimStart())}</div>` : '')
  + '</div>'

/** 打开某场会议的文字记录。draft：精修前的实时草稿（有就给个开关对比） */
export function showDetail(
  m: Meeting, utts: SavedUtterance[], names: Record<string, string>, label: (sp: string) => string, draft?: SavedUtterance[], photos: MeetingPhoto[] = [],
) {
  if (!el.detail) return
  el['detail-title'].textContent = m.title
  // 换了一场会议（或第一次进来）才重置播放栏；改名之类的重画不能打断正在放的录音
  const fresh = detailState?.m.id !== m.id || view !== 'detail'
  if (fresh) { resetPlayer(m.audioSegments > 0, m.durationMs); morePanel(false) }
  detailState = { m, utts, names, label, draft: draft?.length ? draft : undefined, photos }
  if (view !== 'detail') el.note3.className = 'hint'   // 上一场留下的警告别带过来
  renderDetail(false)
  if (view !== 'detail') showView('detail')
}

// ── 播放栏（记录画面底部）──
// 一进来就显示一条"假播放器"（▶ 0:00 / 会议时长），**这时不读录音**。点了它、或点某段的「▶ 时间」，
// 才让 main 把各段 Opus 从 SDK 存储读出来拼成 ogg（一小时约 7 MB，要几秒），拼好换成系统 <audio> 控件开播。
let playerUrl = ''
let playerLoading = false
let playerDurMs = 0
const m_ss = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

function resetPlayer(hasAudio: boolean, durationMs = 0) {
  const audio = $<HTMLAudioElement>('player')
  const fake = $<HTMLButtonElement>('fake-player')
  audio.pause()
  audio.removeAttribute('src')
  audio.hidden = true
  if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = '' }
  pendingSeekMs = null
  playerLoading = false
  playerDurMs = durationMs
  fake.hidden = false
  fake.disabled = false
  $('fake-time').textContent = `0:00 / ${m_ss(durationMs)}`
  $('player-bar').hidden = !hasAudio
}

/** 开始读录音（只读一次；读的过程中再点不重复触发） */
function loadAudio() {
  if (playerUrl || playerLoading || !detailState) return
  playerLoading = true
  $<HTMLButtonElement>('fake-player').disabled = true
  $('fake-time').textContent = t('play.loading')
  handlers?.onPlay(detailState.m.id)
}

/** 点某段的「▶ 时间」：录音还没读就先记下位置并触发读取，读好后跳过去播 */
let pendingSeekMs: number | null = null
function seekTo(ms: number) {
  if ($('player-bar').hidden) return   // 这场会议没有录音
  if (!playerUrl) { pendingSeekMs = ms; loadAudio(); return }
  const audio = $<HTMLAudioElement>('player')
  audio.currentTime = ms / 1000
  void audio.play().catch(() => { /* 用户自己点 */ })
}

/**
 * main 拼好音频后调。id 对不上当前正在看的会议就丢掉（用户已经返回或换了一场）。
 * file 为 null 表示失败（提示由 main 出）
 */
export function setPlayer(id: string, file: File | null) {
  if (view !== 'detail' || detailState?.m.id !== id) return
  const audio = $<HTMLAudioElement>('player')
  const fake = $<HTMLButtonElement>('fake-player')
  playerLoading = false
  if (!file) {
    pendingSeekMs = null
    fake.disabled = false
    $('fake-time').textContent = `0:00 / ${m_ss(playerDurMs)}`
    return
  }
  if (playerUrl) URL.revokeObjectURL(playerUrl)
  playerUrl = URL.createObjectURL(file)
  audio.src = playerUrl
  audio.hidden = false
  fake.hidden = true
  if (pendingSeekMs !== null) {
    // 元数据没到之前设 currentTime 会被忽略
    const at = pendingSeekMs / 1000
    pendingSeekMs = null
    audio.addEventListener('loadedmetadata', () => { audio.currentTime = at }, { once: true })
  }
  // 是用户点了才读的，读好就播。读了几秒的话可能已超过自动播放的时限，放不了就再点一下控件上的播放键
  void audio.play().catch(() => { /* 用户自己点 */ })
}

let styled = false
function injectStyles() {
  if (styled) return
  styled = true
  const style = document.createElement('style')
  style.textContent = `
    :root { color-scheme: dark;
      --bg: #111111; --text: #FFFFFF; --said: #CFCFCB; --dim: #8A8A8A; --rule: rgba(255,255,255,.10);
      --input: rgba(255,255,255,.08); --surface: #1C1C1C; --accent: #FEF991; --on-accent: #232323; --rec: #FF5A4F; }
    /* overscroll-behavior: 滚过头时别露出 WebView 的白底 */
    html, body { margin: 0; background: var(--bg); color: var(--text); overscroll-behavior: none;
      font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Hiragino Sans", "PingFang SC", system-ui, sans-serif;
      letter-spacing: -0.01em; -webkit-text-size-adjust: 100%; }
    #app { min-height: 100vh; display: block; text-align: left; padding: 0; }
    [hidden] { display: none !important; }
    button, input, select, textarea { font: inherit; letter-spacing: 0; color: inherit; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .t { font-variant-numeric: tabular-nums; letter-spacing: 0; }   /* 时间一律等宽数字 */

    /* 所有画面都跟着整页滚，不做内嵌滚动区：iOS 上内嵌区滑到边界会卡住、拉不到底（踩过两次） */
    .panel { display: flex; flex-direction: column; min-height: 100vh; max-width: 640px; margin: 0 auto;
      padding: 20px 20px 0; box-sizing: border-box; }
    /* 首页和记录画面里有输入框（设置、改名）：末尾留 30% 屏高，键盘弹出来之后最底下几项才拉得上来（根 CLAUDE.md） */
    #home::after { content: ""; flex: none; height: 30vh; }
    /* 记录画面：外壳正好一屏高（键盘弹出时跟着缩，见 fitViewport），头部不动，#d-scroll 自己滚 */
    #detail, #live { height: var(--vvh, 100vh); min-height: 0; padding-bottom: 0; overflow: hidden; }
    .d-scroll { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding-bottom: 16px; }
    /* 底栏排进这一屏里（不再 fixed 盖在滚动区上面）：滚动区正好停在底栏上沿，滚动条的下端才对。
       原先滚动区一直伸到屏幕底、靠 96px 内边距躲开底栏 —— 滚动条下面那一截被底栏盖住，看着位置不对 */
    #detail .bottom-bar, #live .bottom-bar { position: static; flex: none; margin: 0 -20px; }
    /* 记录里有改名的输入框：末尾留 30vh，键盘弹出后最底下的段也拉得上来（根 CLAUDE.md） */
    .d-tail { height: 30vh; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.25; margin: 0; word-break: break-word; }

    /* 按钮：黄色＝现在要点的那个；红色＝结束、删除；其余是线框或灰底 */
    .go, .primary { background: var(--accent); color: var(--on-accent); border: 0; border-radius: 12px; height: 48px; padding: 0 18px; font-size: 16px; font-weight: 600; white-space: nowrap; }
    .plain, .ghost { background: transparent; color: var(--text); border: 1px solid var(--rule); border-radius: 12px; height: 48px; padding: 0 16px; font-size: 16px; white-space: nowrap; }
    .soft { background: var(--input); color: var(--text); border: 0; border-radius: 12px; height: 48px; padding: 0 16px; font-size: 16px; font-weight: 500; }
    .danger { background: var(--rec); color: #fff; border: 0; border-radius: 12px; height: 48px; padding: 0 18px; font-size: 16px; font-weight: 600; }
    .small { height: 40px; padding: 0 14px; font-size: 15px; }
    .wide { width: 100%; }
    .plain.on { border-color: var(--text); }
    button:disabled { opacity: .4; }
    .ghost.tiny { height: 32px; padding: 0 10px; font-size: 13px; border-radius: 8px; margin-right: 4px; }
    .link { background: none; border: 0; padding: 0; height: auto; color: var(--accent); font-size: 13px;
      text-decoration: underline; text-underline-offset: 3px; }

    /* 状态：一行字 */
    .status { display: flex; flex-wrap: wrap; gap: 0 12px; margin-top: 4px; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    #home .status-idle { display: none; }
    .status-error { color: var(--rec); }
    .hint { margin: 0; font-size: 13px; line-height: 1.45; color: var(--dim); letter-spacing: 0; }
    .hint:empty { display: none; }
    .hint a { color: var(--accent); text-underline-offset: 3px; }
    .url { color: var(--text); user-select: all; -webkit-user-select: all; } .hint.warn { color: var(--rec); }
    .dim { color: var(--dim); font-size: 13px; letter-spacing: 0; }

    /* 设置：平时收着，右上角的按钮开关它（<details> 自己的标题行不要） */
    .settings { margin-top: 14px; padding-bottom: 6px; border-bottom: 1px solid var(--rule); }
    .settings > summary { display: none; }
    .group-title { font-size: 13px; color: var(--dim); letter-spacing: 0; margin: 18px 0 10px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    .field label { font-size: 13px; color: var(--dim); letter-spacing: 0; }
    input[type=text], input[type=password], select, textarea { background: var(--input); border: 0; border-radius: 12px;
      padding: 0 14px; height: 48px; font-size: 16px; width: 100%; box-sizing: border-box; }
    textarea { height: auto; padding: 12px 14px; line-height: 1.4; resize: vertical; }
    .key-wrap { display: flex; gap: 8px; } .key-wrap input { flex: 1; min-width: 0; }
    .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 14px; }
    .row .field { flex: 1 1 140px; min-width: 0; margin-bottom: 0; }
    .check { display: flex; align-items: center; justify-content: space-between; gap: 14px; min-height: 48px; margin-bottom: 4px; }
    .what { flex: 1; min-width: 0; }
    .what small { display: block; font-size: 13px; line-height: 1.4; color: var(--dim); letter-spacing: 0; }
    .sw { flex: none; appearance: none; -webkit-appearance: none; margin: 0; width: 50px; height: 30px; border-radius: 15px;
      background: rgba(255,255,255,.16); position: relative; transition: background .15s; }
    .sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #D8D8D8; transition: left .15s; }
    .sw:checked { background: var(--accent); }
    .sw:checked::after { left: 23px; background: var(--on-accent); }
    .actions { display: flex; align-items: center; gap: 12px; margin: 10px 0; }
    .saved { font-size: 13px; color: var(--dim); }

    /* 开始录音 */
    .start { display: flex; flex-direction: column; padding: 16px 0 18px; border-bottom: 1px solid var(--rule); }
    .ctx { margin-top: 6px; }
    .ctx > summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; cursor: pointer; }
    .ctx > summary::-webkit-details-marker { display: none; }
    .ctx > summary::after { content: ''; flex: none; width: 8px; height: 8px; margin-right: 4px; border-right: 1.5px solid var(--dim); border-top: 1.5px solid var(--dim); transform: rotate(45deg); }
    .ctx[open] > summary::after { transform: rotate(135deg); }
    .ctx[open] > summary { margin-bottom: 8px; }
    .start #rec { margin-top: 10px; }
    .start #note { margin-top: 10px; }

    /* 会议列表：一场一块，左边一块日历牌，右边是「下一步」或箭头 */
    .meetings { display: flex; flex-direction: column; gap: 8px; margin: 0 -8px; padding-top: 12px; }
    .meetings .empty { padding: 20px 8px; }
    .m-count { padding: 0 8px 2px; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .meeting { position: relative; overflow: hidden; border-radius: 16px; touch-action: pan-y; }
    .meeting.deleting { opacity: .5; pointer-events: none; }
    /* 左滑把整块内容推开 116px，右边露出的空位里是改名和垃圾桶（iOS 式） */
    .m-inner { position: relative; z-index: 1; padding: 12px 14px 12px 12px; background: var(--surface); border-radius: 16px; transition: transform .18s ease-out; }
    .meeting.open .m-inner { transform: translateX(-116px); }
    .m-delete, .m-edit { position: absolute; top: 50%; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%;
      color: #fff; display: flex; align-items: center; justify-content: center; transform: translateY(-50%); }
    .m-delete { right: 6px; background: var(--rec); }
    .m-edit { right: 58px; background: #3A3A3A; }
    .m-edit:disabled, .m-delete:disabled { opacity: .35; }
    .m-tap { display: flex; align-items: center; gap: 14px; cursor: pointer; }
    .m-tap.off { cursor: default; }
    .m-tap:not(.off):active { opacity: .6; }
    .m-date { flex: none; width: 54px; height: 56px; border-radius: 12px; background: rgba(255,255,255,.07);
      display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .m-date b { font-size: 22px; font-weight: 500; line-height: 1.1; letter-spacing: -0.02em; }
    .m-date small { margin-top: 2px; font-size: 11px; color: var(--dim); letter-spacing: 0; white-space: nowrap; }
    .m-text { flex: 1; min-width: 0; }
    .m-head { font-size: 17px; font-weight: 500; line-height: 1.3; word-break: break-word; }
    .m-chev { flex: none; width: 8px; height: 8px; margin-right: 2px; border-right: 1.5px solid #6A6A6A; border-top: 1.5px solid #6A6A6A; transform: rotate(45deg); }
    .next { flex: none; height: 32px; padding: 0 12px; border-radius: 16px; border: 1px solid rgba(254,249,145,.5); background: none;
      color: var(--accent); font-size: 13px; white-space: nowrap; }
    .m-meta { margin-top: 3px; font-size: 13px; line-height: 1.5; color: var(--dim); letter-spacing: 0; font-variant-numeric: tabular-nums; }
    .bad { color: var(--rec); }

    /* 录音中：计时是整页最大的字，前面的红方块和眼镜顶栏的 ■ REC 是同一个意思 */
    .live { min-height: auto; padding-bottom: 96px; }
    .live-ttl { font-size: 16px; color: var(--dim); word-break: break-word; }
    .clock { display: flex; align-items: center; gap: 14px; margin-top: 2px; }
    .sq { flex: none; width: 18px; height: 18px; border-radius: 2px; background: var(--rec); animation: rec 1.6s ease-in-out infinite; }
    #live.paused .sq { background: var(--dim); animation: none; }
    @keyframes rec { 0%, 55% { opacity: 1; } 75% { opacity: .3; } 100% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .sq { animation: none; } .sw, .sw::after, .m-inner { transition: none; } }
    #clock { font-size: 56px; font-weight: 300; line-height: 1.1; letter-spacing: -0.02em; }
    .live-sub { display: flex; flex-wrap: wrap; gap: 0 12px; margin-top: 4px; font-size: 13px; color: var(--dim); letter-spacing: 0; font-variant-numeric: tabular-nums; }
    .live-sub .status { margin: 0; }
    #note2 { margin-top: 6px; }
    .flow { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--rule); }

    /* 会议记录 */
    .back { align-self: flex-start; display: inline-flex; align-items: center; background: none; border: 0; height: 36px; padding: 0 12px 0 0; color: var(--dim); font-size: 15px; }
    .back::before { content: ''; width: 8px; height: 8px; margin: 0 6px 0 2px; border-left: 1.5px solid var(--dim); border-bottom: 1.5px solid var(--dim); transform: rotate(45deg); }
    #detail h1 { margin-top: 4px; }
    .d-meta { margin-top: 4px; font-size: 13px; color: var(--dim); letter-spacing: 0; font-variant-numeric: tabular-nums; }
    .d-acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
    .more { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px 10px; margin-top: 12px; padding: 14px; border: 1px solid var(--rule); border-radius: 12px; }
    .more select { width: 100%; min-width: 0; height: 40px; }
    .more .wide { grid-column: 1 / -1; }
    .seg { align-self: flex-start; display: inline-flex; background: var(--input); border-radius: 10px; padding: 3px; margin-top: 12px; }
    .seg button { height: 32px; padding: 0 14px; border: 0; border-radius: 8px; background: none; color: var(--dim); font-size: 14px; }
    .seg button.on { background: #3A3A3A; color: var(--text); }
    #note3 { margin-top: 10px; }
    .record { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--rule); }
    .ai-box { margin-top: 14px; padding: 12px 14px; border: 1px solid var(--rule); border-left: 3px solid var(--accent, #FEF991); border-radius: 12px; }
    .ai-box .who { font-size: 12px; color: var(--dim); margin-bottom: 6px; }
    .ai-text { font-size: 17px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
    .ai-box[hidden] { display: none; }
    .bare p { margin: 6px 0 16px; font-size: 18px; line-height: 1.5; }
    .bare button + button { margin-top: 10px; }

    /* 一段发言：第一行是「时刻 + 说话人」，下面的字铺满整行。正在播的那一段左边一条黄线 */
    .utt { margin: 0 0 16px -15px; padding-left: 12px; border-left: 3px solid transparent; word-break: break-word; }
    .utt.playing { border-left-color: var(--accent); }
    .u-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
    .utt.photo .t { font-size: 13px; color: var(--dim); font-variant-numeric: tabular-nums; }
    .utt.photo .cap { font-size: 14px; color: var(--said); }
    .utt.photo .ph-thumb { display: block; max-width: 200px; max-height: 150px; border-radius: 10px; margin-top: 6px; cursor: zoom-in; }
    .lightbox { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.94); display: flex; flex-direction: column; gap: 12px;
      padding: calc(12px + env(safe-area-inset-top)) 16px calc(12px + env(safe-area-inset-bottom)); }
    .lightbox[hidden] { display: none; }
    .lb-head { display: flex; align-items: center; gap: 10px; } .lb-head span { flex: 1; color: var(--dim); font-variant-numeric: tabular-nums; }
    #lb-img { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
    #lb-cap { height: 44px; border: 0; border-radius: 12px; background: var(--input); color: inherit; padding: 0 14px; font: inherit; }
    .u-head:empty { display: none; }
    .play-from { background: none; border: 0; height: auto; padding: 2px 0; font-size: 13px; color: var(--dim); font-variant-numeric: tabular-nums; }
    .utt.playing .play-from { color: var(--text); }
    .utt b { font-size: 13px; font-weight: 600; letter-spacing: 0; }
    .utt b.spk { cursor: pointer; text-decoration: underline dotted var(--dim); text-underline-offset: 4px; }
    .spk-in { width: 10em !important; height: 36px !important; padding: 0 10px !important; font-size: 15px !important; margin-right: 6px; }
    .src { font-size: 14px; line-height: 1.5; color: var(--dim); letter-spacing: 0; }
    .dst { font-size: 18px; line-height: 1.45; color: var(--said); }
    .utt.playing .dst { color: var(--text); }
    .sent.now { color: var(--text); }
    .utt i { color: #6E6E6E; font-style: normal; }
    /* 正在说的那一句：最大的字（只在录音进行中） */
    #live:not(.paused) .flow .utt:last-child .dst { font-size: 24px; line-height: 1.35; font-weight: 500; color: var(--text); letter-spacing: -0.02em; }

    /* 固定在屏幕底部的一条：录音时是暂停／结束，记录画面是播放 */
    .bottom-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 10px; align-items: center;
      padding: 12px 20px calc(12px + env(safe-area-inset-bottom)); background: rgba(17,17,17,.96); border-top: 1px solid var(--rule); }
    .bottom-bar button { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; }
    .bottom-bar .ico { display: inline-flex; }
    #player { flex: 1; min-width: 0; height: 40px; }
    .fake-player { justify-content: flex-start !important; gap: 12px !important; min-width: 0; height: 48px; padding: 0; border: 0; background: none;
      color: var(--dim); font-size: 13px; font-variant-numeric: tabular-nums; }
    .fake-player .ico { flex: none; width: 44px; height: 44px; border-radius: 50%; background: var(--text); color: #111; align-items: center; justify-content: center; }
    .fake-track { flex: 1; height: 4px; border-radius: 2px; background: rgba(255,255,255,.16); }

    .toast { position: fixed; left: 16px; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); z-index: 10;
      display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 12px;
      background: #2E2E2E; color: var(--text); font-size: 14px; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
    .toast.warn { color: var(--rec); }
    .toast.above-bar { bottom: calc(96px + env(safe-area-inset-bottom)); }
    .toast span { flex: 1; }
    .ask { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center;
      padding: 24px; background: rgba(0,0,0,.6); }
    .ask-card { width: 100%; max-width: 360px; background: #1F1F1F; border: 1px solid var(--rule); border-radius: 16px; padding: 20px; }
    .ask-card p { margin: 0 0 18px; font-size: 16px; line-height: 1.55; }
    .ask-card label { display: block; margin-bottom: 8px; font-size: 13px; color: var(--dim); }
    .ask-card input { margin-bottom: 18px; }
    .ask-btns { display: flex; gap: 10px; justify-content: flex-end; }
    footer { margin-top: 24px; font-size: 12px; color: var(--dim); text-align: center; letter-spacing: 0; }`
  document.head.appendChild(style)
}
