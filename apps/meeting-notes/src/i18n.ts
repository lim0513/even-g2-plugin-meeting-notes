// 多语言：界面 + 眼镜文案。三语并排一张表，照 jp-train-hub 的 i18n.ts。
//
// 语言来源：设置里「界面语言」，默认跟手机（navigator.language），可改。
// 眼镜上的字只用汉字 / ASCII / 已验过的符号（■ □ | !），固件字库缺字是静默空白（根 CLAUDE.md）。
//
// 表里 ja 栏容易被隔壁的中文带跑（写出「录音」「设置」这种假日语），
// test/fake-japanese.mjs 会机器查，`npm test` 跑。

import { KO } from './i18n-ko.ts'

// ko 是 2026-12 加的，单独一张表（i18n-ko.ts），译文未经母语者校对（设置里标了 beta）。缺的键退回英语
export type Lang = 'zh' | 'ja' | 'en' | 'ko'
export const LANGS: Lang[] = ['zh', 'ja', 'en', 'ko']
export const LANG_NAMES: Record<Lang, string> = { zh: '中文', ja: '日本語', en: 'English', ko: '한국어 (beta)' }

/** 下面这张表里并排写的三种语言 */
type Row = Record<'zh' | 'ja' | 'en', string>

const D: Record<string, Row> = {
  // ── 通用 ──
  'app.title': { zh: '会议记录', ja: '会議記録', en: 'Meeting Notes' },
  'meeting': { zh: '会议', ja: '会議', en: 'Meeting' },
  'save': { zh: '保存', ja: '保存', en: 'Save' },
  'saved': { zh: '已保存', ja: '保存しました', en: 'Saved' },
  'cancel': { zh: '取消', ja: 'キャンセル', en: 'Cancel' },
  'back': { zh: '返回', ja: '戻る', en: 'Back' },
  'retitle': { zh: '修改会议名称', ja: '会議名を変更', en: 'Rename meeting' },
  'delete': { zh: '删除', ja: '削除', en: 'Delete' },
  'show': { zh: '显示', ja: '表示', en: 'Show' },
  'hide': { zh: '隐藏', ja: '隠す', en: 'Hide' },
  /** 「人物N」—— 眼镜、手机、导出都用这个 */
  'person': { zh: '人物{n}', ja: '話者{n}', en: 'Speaker {n}' },
  /** 「人物N：」后面的分隔 */
  'person.sep': { zh: '：', ja: '：', en: ': ' },

  // ── 状态胶囊 ──
  'status.rec': { zh: '录音中', ja: '録音中', en: 'Recording' },
  'status.paused': { zh: '已暂停', ja: '一時停止', en: 'Paused' },
  'status.idle': { zh: '待机', ja: '待機', en: 'Idle' },
  'status.setup': { zh: '待设置', ja: '未設定', en: 'Setup' },
  'status.error': { zh: '错误', ja: 'エラー', en: 'Error' },
  'status.noPersist': { zh: '不保存录音', ja: '録音は保存されません', en: 'not saving audio' },
  'status.onlyRec': { zh: '仅录音', ja: '録音のみ', en: 'audio only' },
  'status.captions': { zh: '字幕', ja: '字幕', en: 'captions' },
  'status.captionsStopped': { zh: '字幕已停', ja: '字幕停止', en: 'captions stopped' },
  'status.captionsConnecting': { zh: '字幕连接中', ja: '字幕接続中', en: 'connecting' },
  'status.noKey': { zh: '没有 Key，只能录音', ja: 'Key 未設定、録音のみ', en: 'no key, audio only' },

  // ── 设置面板 ──
  'settings': { zh: '设置', ja: '設定', en: 'Settings' },
  'lang': { zh: '界面语言', ja: '表示言語', en: 'Language' },
  'lang.auto': { zh: '跟随手机', ja: 'スマホに合わせる', en: 'Same as phone' },
  'apiKey.placeholder': { zh: '粘贴你的 Soniox Key', ja: 'Soniox の Key を貼り付け', en: 'Paste your Soniox key' },
  'apiKey.hint': {
    zh: '用你自己的 Key，费用算在你自己账上。在 {link} 申请。只存在这台手机上。不填则只录音、不出字幕。',
    ja: '自分の Key を使います（料金は自分のアカウントに）。{link} で取得。このスマホにだけ保存。未入力なら録音のみで字幕は出ません。',
    en: 'Use your own key; usage is billed to your account. Get one at {link}. Stored only on this phone. Without a key the app only records, no captions.',
  },
  'group.glasses': { zh: '眼镜显示', ja: 'グラスの表示', en: 'Glasses display' },
  'target': { zh: '翻译成', ja: '翻訳先', en: 'Translate to' },
  'target.none': { zh: '不翻译（只记录原文）', ja: '翻訳しない（原文のみ）', en: 'No translation (original only)' },
  'mic': { zh: '麦克风', ja: 'マイク', en: 'Microphone' },
  'mic.glasses': { zh: '眼镜', ja: 'グラス', en: 'Glasses' },
  'mic.phone': { zh: '手机（放桌上）', ja: 'スマホ（机に置く）', en: 'Phone (on the table)' },
  /** 眼镜第一行右端 */
  'mic.glasses.short': { zh: '麦:眼镜', ja: 'マイク:グラス', en: 'Mic:Glasses' },
  'mic.phone.short': { zh: '麦:手机', ja: 'マイク:スマホ', en: 'Mic:Phone' },
  'hints': { zh: '会议里会出现的语言（语言码，逗号分隔）', ja: '会議で使われる言語（言語コード、カンマ区切り）', en: 'Languages spoken in the meeting (codes, comma-separated)' },
  'hints.hint': {
    zh: '只是给识别的提示，不是限定——没列的语言照样会被识别。但只列一种会把别的语言往它上面硬靠（实测：只写 ja 时中文被听成日语），所以会议里会出现的都写上。代码见翻译下拉框。',
    ja: '認識のヒントであって制限ではありません。書いていない言語も認識されます。ただし一つだけ書くと他の言語がそれに引き寄せられます（ja だけだと中国語が日本語として認識された実例あり）。会議で出る言語は全部書いてください。コードは翻訳先の一覧を参照。',
    en: 'Hints only, not a restriction: unlisted languages are still recognized. But listing a single language pulls others toward it (with only "ja", Chinese was heard as Japanese), so list every language that will be spoken. Codes are in the translation dropdown.',
  },
  'showSrc': { zh: '显示原文', ja: '原文を表示', en: 'Show original' },
  'showSrc.dim': { zh: '（说什么语言显示什么；关掉则只显示译文）', ja: '（話された言語のまま。オフなら訳文だけ）', en: '(as spoken; off = translation only)' },
  'speakerLabels': { zh: '标出说话人', ja: '話者を表示', en: 'Label speakers' },
  'speakerLabels.dim': { zh: '（人物1 / 人物2 …）', ja: '（話者1 / 話者2 …）', en: '(Speaker 1 / Speaker 2 …)' },
  'storage.hint': {
    zh: '录音（压缩后约 7 MB/小时）和文字记录存在 Even App 里，只有本插件能读；卸载会一起删，请会后及时导出。',
    ja: '録音（圧縮後 約 7 MB/時）と文字記録は Even App 内に保存され、このアプリだけが読めます。アンインストールで一緒に消えるので、会議後は早めにエクスポートしてください。',
    en: 'Recordings (~7 MB/hour compressed) and transcripts are stored inside the Even App and readable only by this plugin; uninstalling deletes them, so export after each meeting.',
  },

  // ── 开始录音 ──
  'title.placeholder': { zh: '会议标题（可不填）', ja: '会議名（省略可）', en: 'Meeting title (optional)' },
  'ctx.summary': { zh: '本次会议背景（可不填，记住上次填的）', ja: '今回の会議の背景（省略可、前回の内容を記憶）', en: 'Meeting context (optional, remembers last time)' },
  'terms': { zh: '术语 terms — 逗号分隔', ja: '用語 terms — カンマ区切り', en: 'Terms — comma-separated' },
  'terms.placeholder': { zh: '田中, 佐藤, 稟議, 検収, ○○プロジェクト', ja: '田中, 佐藤, 稟議, 検収, ○○プロジェクト', en: 'Tanaka, Sato, ringi, acceptance test, Project X' },
  'terms.hint': {
    zh: '人名、公司名、产品名这类生僻词。让识别<b>按这个写法</b>输出，不会听成同音的别的字。',
    ja: '人名・社名・製品名などの珍しい語。認識結果を<b>この表記で</b>出させ、同音の別の字にならないようにします。',
    en: 'Rare words such as names, companies, products. Makes recognition output <b>this exact spelling</b> instead of a homophone.',
  },
  'tt': { zh: '固定译法 translation_terms — 每行「原文=译文」', ja: '訳語の固定 translation_terms — 1 行に「原文=訳文」', en: 'Translation terms — one "source=target" per line' },
  'tt.placeholder': { zh: '田中=田中\n稟議=内部审批\n検収=验收', ja: '田中=田中\n稟議=稟議\n検収=検収', en: 'Tanaka=Tanaka\nringi=internal approval\nkenshu=acceptance' },
  'tt.hint': {
    zh: '规定某个词<b>怎么翻</b>。人名写成「田中=田中」就不会被意译；内部用语、歧义词也在这儿定。',
    ja: 'ある語を<b>どう訳すか</b>を固定します。人名を「田中=田中」と書けば意訳されません。社内用語や多義語もここで。',
    en: 'Fixes <b>how a word is translated</b>. "Tanaka=Tanaka" keeps a name from being paraphrased; internal jargon and ambiguous words go here too.',
  },
  'general': { zh: '会议信息 general — 每行「键=值」', ja: '会議情報 general — 1 行に「キー=値」', en: 'General info — one "key=value" per line' },
  'general.placeholder': { zh: 'topic=来期の見積もり\nspeakers=3 speakers\ndialect=东北话', ja: 'topic=来期の見積もり\nspeakers=3 speakers\ndialect=関西弁', en: 'topic=next quarter estimate\nspeakers=3 speakers\ndialect=Kansai' },
  'general.hint': {
    zh: '告诉模型会议是干什么的。键<b>没有固定清单</b>，自己起，尽量短、最多 10 条。官方示例里用过的：<b>domain</b> 领域（例 domain=製造業）· <b>topic</b> 主题 · <b>setting</b> 场合（例 setting=週次定例会議）· <b>organization</b> 公司 · <b>location</b> 地点 · <b>speakers</b> 说话人数和构成（例 speakers=3 speakers, 2 male 1 female，文档说能帮说话人区分）· <b>language</b> / <b>instructions</b> 语言要求 · 也可以直接拿角色当键（例 部長=田中）。口音没有专门参数，写 dialect=东北话 这类属于实验性用法，不保证有效。',
    ja: '会議が何の場かをモデルに伝えます。キーに<b>決まった一覧はなく</b>自由。短く、最大 10 件。公式の例にあるもの：<b>domain</b> 分野（例 domain=製造業）· <b>topic</b> 議題 · <b>setting</b> 場（例 setting=週次定例会議）· <b>organization</b> 会社 · <b>location</b> 場所 · <b>speakers</b> 話者の人数と構成（例 speakers=3 speakers, 2 male 1 female。話者分離に効くとのこと）· <b>language</b> / <b>instructions</b> 言語の指示 · 役職をキーにしても可（例 部長=田中）。訛りの専用項目はなく、dialect=関西弁 のような書き方は実験的で効果は保証されません。',
    en: 'Tells the model what the meeting is about. Keys are <b>free-form</b>: keep them short, at most 10. Used in official examples: <b>domain</b> (e.g. domain=manufacturing) · <b>topic</b> · <b>setting</b> (e.g. setting=weekly sync) · <b>organization</b> · <b>location</b> · <b>speakers</b> count and makeup (e.g. speakers=3 speakers, 2 male 1 female; said to help diarization) · <b>language</b> / <b>instructions</b> · a role can be a key too (e.g. manager=Tanaka). There is no accent parameter; dialect=Kansai is experimental and not guaranteed.',
  },
  'text': { zh: '背景资料 text — 自由文本', ja: '背景資料 text — 自由記述', en: 'Background text — free text' },
  'text.placeholder': { zh: '议程、上次纪要、相关文档的摘要…', ja: '議題、前回の議事録、関連資料の要約…', en: 'Agenda, last minutes, summary of related documents…' },
  'text.hint': {
    zh: '影响最弱的一项，适合放大段资料。四项合计上限约 1 万字符，超了 Soniox 会拒绝连接。四项随这场会议存一份，会后处理也用。',
    ja: '効き目は一番弱く、長めの資料向け。4 項目合計で約 1 万文字まで。超えると Soniox が接続を拒否します。4 項目はこの会議と一緒に保存され、会議後の処理でも使います。',
    en: 'Weakest of the four, good for longer material. All four together must stay under ~10,000 characters or Soniox rejects the connection. Saved with this meeting and reused for the refine.',
  },
  'recOnly': { zh: '只录音', ja: '録音のみ', en: 'Record only' },
  'recOnly.dim': { zh: '不连 Soniox、不出字幕，会后再精修或翻译', ja: 'Soniox に接続せず字幕なし。あとで精修または翻訳', en: 'no Soniox, no captions; refine or translate afterwards' },
  'rec.start': { zh: '开始录音', ja: '録音開始', en: 'Start recording' },
  'rec.note': { zh: '开始前请告知与会者：本会议将被录音。', ja: '開始前に参加者へ録音する旨を伝えてください。', en: 'Tell the participants the meeting is being recorded.' },
  'meetings': { zh: '会议', ja: '会議一覧', en: 'Meetings' },
  'footer.glasses': { zh: '眼镜：长按 开始录音 · 双击 退出', ja: 'グラス：長押し 録音開始 · ダブルタップ 終了', en: 'Glasses: long-press to record · double-tap to exit' },
  'footer.storage': { zh: '存储位置', ja: '保存先', en: 'storage' },

  // ── 录音画面 ──
  'pause': { zh: '暂停', ja: '一時停止', en: 'Pause' },
  'photo': { zh: '拍照', ja: '写真', en: 'Photo' },
  'photo.mark': { zh: '照片', ja: '写真', en: 'Photo' },
  'photo.notRecording': { zh: '录音中才能拍照', ja: '写真は録音中にだけ撮れます', en: 'Photos can only be taken while recording' },
  'photo.fail': { zh: '照片没存上：{e}', ja: '写真を保存できませんでした：{e}', en: 'Photo not saved: {e}' },
  'photo.readFail': { zh: '照片读不出来：{e}', ja: '写真を読み込めませんでした：{e}', en: 'Could not read the photo: {e}' },
  'photo.caption': { zh: '标注（选填）', ja: 'メモ（任意）', en: 'Caption (optional)' },
  'photo.share': { zh: '分享', ja: '共有', en: 'Share' },
  'photo.close': { zh: '关闭', ja: '閉じる', en: 'Close' },
  'g.photo': { zh: '照片 已记录', ja: '写真 記録済み', en: 'Photo saved' },
  'resume': { zh: '继续', ja: '再開', en: 'Resume' },
  'stop': { zh: '结束', ja: '終了', en: 'Stop' },
  'live.hint': { zh: '眼镜：长按 暂停／继续 · 单击 要点（填了 AI Key 时） · 菜单 结束', ja: 'グラス：長押し 一時停止／再開 · タップ 要点（AI の Key がある場合） · メニュー 終了', en: 'Glasses: long-press pause/resume · tap for key facts (with an AI key) · menu to stop' },
  'transcript': { zh: '逐字稿', ja: '文字起こし', en: 'Transcript' },

  // ── 会议记录画面 ──
  'record': { zh: '会议记录', ja: '会議記録', en: 'Transcript' },
  'compare.draft': { zh: '看实时草稿', ja: 'リアルタイム版を見る', en: 'Show live draft' },
  'compare.refined': { zh: '看精修版', ja: '精修版を見る', en: 'Show refined' },
  'detail.segs': { zh: '{n} 段', ja: '{n} 発言', en: '{n} utterance(s)' },
  'tag.draft': { zh: '实时草稿（对比用）', ja: 'リアルタイム版（比較用）', en: 'live draft (for comparison)' },
  'detail.renameTip': { zh: '点名字可以改名；点前面的时刻，从那一段开始播。', ja: '名前をタップすると変更できます。前の時刻をタップすると、その発言から再生します。', en: 'Tap a name to rename it; tap the time in front to play from that point.' },
  'detail.empty': { zh: '这场会议没有文字记录（没填 Key，或字幕没连上）。录音仍可导出音频。', ja: 'この会議には文字記録がありません（Key 未設定か、字幕が接続できなかった）。録音はエクスポートできます。', en: 'No transcript for this meeting (no key, or captions never connected). The audio can still be exported.' },
  'rename.placeholder': { zh: '名字', ja: '名前', en: 'Name' },
  'rename.title': { zh: '点一下改名', ja: 'タップして改名', en: 'Tap to rename' },

  // ── 会议列表 ──
  'list.empty': { zh: '还没有录音。', ja: 'まだ録音はありません。', en: 'No recordings yet.' },
  'tag.live': { zh: '进行中', ja: '進行中', en: 'live' },
  'tag.unfinished': { zh: '没有正常结束', ja: '正常に終了していません', en: 'did not end properly' },
  'tag.recOnly': { zh: '只有录音', ja: '録音のみ', en: 'audio only' },
  'tag.translated': { zh: '已翻译', ja: '翻訳済み', en: 'translated' },
  'tag.deleting': { zh: '正在删除…', ja: '削除中…', en: 'deleting…' },
  'tag.refined': { zh: '已精修', ja: '精修済み', en: 'refined' },
  'list.sessions': { zh: '续录 {n} 次', ja: '再開 {n} 回', en: 'resumed {n}×' },
  'list.noAudio': { zh: '无录音', ja: '録音なし', en: 'no audio' },
  'btn.txt': { zh: '导出记录', ja: '記録を書き出す', en: 'Export record' },
  'export.photos': { zh: '{n} 张照片', ja: '写真 {n} 枚', en: '{n} photo(s)' },
  'btn.audio': { zh: '导出音频', ja: '音声書き出し', en: 'Export audio' },
  'btn.copy': { zh: '复制文字', ja: 'テキストをコピー', en: 'Copy text' },
  'btn.refine': { zh: '精修', ja: '精修', en: 'Refine' },
  // 重新设计后的手机页面用的
  'more': { zh: '更多', ja: 'その他', en: 'More' },
  'btn.refineAgain': { zh: '重新精修', ja: 'もう一度仕上げる', en: 'Refine again' },
  'ver.refined': { zh: '精修版', ja: '仕上げ版', en: 'Refined' },
  'ver.draft': { zh: '实时草稿', ja: 'リアルタイムの下書き', en: 'Live draft' },
  'next.toText': { zh: '转成文字', ja: '文字に起こす', en: 'Transcribe' },
  'next.toTextTr': { zh: '转成文字并翻译', ja: '文字に起こして翻訳する', en: 'Transcribe and translate' },
  'bare.lead': { zh: '这场会议只有录音，还没有文字。', ja: 'この会議は録音だけで、まだ文字がありません。', en: 'This meeting has audio only, no text yet.' },
  'dur.min': { zh: '{n} 分钟', ja: '{n} 分', en: '{n} min' },
  'list.count': { zh: '{n} 场会议', ja: '会議 {n} 件', en: '{n} meetings' },
  'sep': { zh: '，', ja: '、', en: ', ' },
  'play.loading': { zh: '读取录音中…', ja: '録音を読み込み中…', en: 'Loading audio…' },
  'tr.btn': { zh: '翻译', ja: '翻訳', en: 'Translate' },
  'tr.go': { zh: '开始', ja: '開始', en: 'Start' },
  'tr.hint': { zh: '用选的语言把这场录音重新转写一遍并翻译（等同精修，按 Soniox 异步转写计费一次）。逐字稿会换成新版本，说话人编号重排、起过的名字要重起；原来的留作草稿可对比。', ja: '選んだ言語でこの録音をもう一度文字起こしして翻訳します（精修と同じ処理で、Soniox の非同期文字起こし 1 回分の料金）。文字記録は新しい版に置き換わり、話者番号は振り直し、付けた名前は付け直しになります。元の版は下書きとして比較できます。', en: 'Re-transcribes this recording and translates it into the chosen language (same as Refine; one Soniox async transcription is billed). The transcript is replaced, speaker numbers are reset and names must be re-entered; the old one stays as a draft for comparison.' },
  'play.from': { zh: '从这里开始播放', ja: 'ここから再生', en: 'Play from here' },
  'play.fail': { zh: '读不出录音：{e}', ja: '録音を読めません：{e}', en: 'Cannot load audio: {e}' },
  'play.unsupported': { zh: '这台手机放不了这种格式（Ogg Opus）。请用「导出音频」到别的播放器里听。', ja: 'この端末ではこの形式（Ogg Opus）を再生できません。「音声書き出し」で別のプレーヤーへ。', en: 'This phone cannot play this format (Ogg Opus). Use "Export audio" and play it elsewhere.' },
  'confirm.delete': { zh: '删除这场会议的录音和文字记录？不可恢复。', ja: 'この会議の録音と文字記録を削除しますか？元に戻せません。', en: 'Delete this meeting\'s recording and transcript? This cannot be undone.' },

  // ── 提示条 / 通知 ──
  'note.live': { zh: '录音中，字幕已连接。点「人物N」可改名；眼镜长按可暂停。', ja: '録音中、字幕接続済み。「話者N」をタップで改名。グラスの長押しで一時停止。', en: 'Recording, captions connected. Tap "Speaker N" to rename; long-press the glasses to pause.' },
  'note.captionsStopped': { zh: '字幕已停：{d}。录音继续。', ja: '字幕停止：{d}。録音は続きます。', en: 'Captions stopped: {d}. Recording continues.' },
  'note.battery': { zh: '眼镜电量只剩 {n}%。', ja: 'グラスの電池が残り {n}% です。', en: 'Glasses battery at {n}%.' },
  'note.reconnecting': { zh: '字幕重连中：{d}', ja: '字幕を再接続中：{d}', en: 'Reconnecting captions: {d}' },
  'note.startKey': { zh: '录音中，字幕连接中。眼镜长按可暂停。', ja: '録音中、字幕を接続中。グラスの長押しで一時停止。', en: 'Recording, connecting captions. Long-press the glasses to pause.' },
  'note.startRecOnly': { zh: '录音中（只录音，不出字幕）。眼镜长按可暂停。', ja: '録音中（録音のみ、字幕なし）。グラスの長押しで一時停止。', en: 'Recording (record only, no captions). Long-press the glasses to pause.' },
  'note.startNoKey': { zh: '录音中（没有 Key，不出字幕）。眼镜长按可暂停。', ja: '録音中（Key 未設定、字幕なし）。グラスの長押しで一時停止。', en: 'Recording (no key, no captions). Long-press the glasses to pause.' },
  'note.ringNoPause': { zh: '戒指长按不会暂停（容易误触）。要暂停请在眼镜镜腿上长按，或在手机上点', ja: 'リングの長押しでは一時停止しません（誤操作防止）。一時停止はグラスのつるを長押しするか、スマホで操作してください', en: 'A long press on the ring does not pause (too easy to trigger by accident). To pause, long-press the glasses temple or use the phone' },
  'note.startFail': { zh: '开始失败：{e}', ja: '開始できません：{e}', en: 'Could not start: {e}' },
  'note.saved': { zh: '已保存：{t}，{d}。可在下面导出。', ja: '保存しました：{t}、{d}。下からエクスポートできます。', en: 'Saved: {t}, {d}. Export below.' },
  'note.cannotRead': { zh: '读不出文字记录：{e}', ja: '文字記録を読めません：{e}', en: 'Cannot read transcript: {e}' },
  'note.nameNotSaved': { zh: '名字没存上：{e}', ja: '名前を保存できません：{e}', en: 'Name not saved: {e}' },
  'note.settingsNotSaved': { zh: '设置没存上', ja: '設定を保存できません', en: 'settings not saved' },
  'note.noWebCodecs': { zh: '这个设备没有 WebCodecs，录音不会保存，只能出字幕。', ja: 'この端末には WebCodecs がなく、録音は保存されません。字幕のみ。', en: 'This device has no WebCodecs; audio will not be saved, captions only.' },
  'note.resumed': { zh: '上次会议没正常结束，已自动续录。', ja: '前回の会議が正常に終了していなかったため、自動で再開しました。', en: 'Last meeting did not end properly; recording resumed automatically.' },
  'note.resumeFail': { zh: '续录失败：{e}', ja: '再開できません：{e}', en: 'Could not resume: {e}' },
  'note.silence': { zh: '20 分钟没有人声，字幕已暂停（录音继续）。会议结束请结束会议。', ja: '20 分間声がないため字幕を一時停止しました（録音は継続）。会議が終わったら終了してください。', en: 'No voice for 20 minutes, captions paused (recording continues). Stop the meeting when it is over.' },
  'copied': { zh: '已复制到剪贴板。', ja: 'クリップボードにコピーしました。', en: 'Copied to clipboard.' },
  'copyFail': { zh: '复制失败。', ja: 'コピーできません。', en: 'Copy failed.' },

  // ── 精修 ──
  'tr.noKey': { zh: '没有 Soniox Key，不能翻译。先在设置里填上。', ja: 'Soniox の Key がないため翻訳できません。設定で入力してください。', en: 'No Soniox key, cannot translate. Enter one in Settings first.' },
  'confirm.ok': { zh: '继续', ja: '続ける', en: 'Continue' },
  'confirm.refineAgain': {
    zh: '这场会议已经精修过。再精修一次会重新提交给 Soniox（再计费一次），并替换现在的文字记录。继续吗？',
    ja: 'この会議は精修済みです。もう一度精修すると Soniox に再送信され（再度課金）、現在の文字記録が置き換わります。続けますか？',
    en: 'This meeting has already been refined. Refining again resubmits it to Soniox (billed again) and replaces the current transcript. Continue?',
  },
  'confirm.translateAgain': {
    zh: '这场会议已经翻译过。再翻译一次会重新提交给 Soniox（再计费一次），并替换现在的文字记录。继续吗？',
    ja: 'この会議は翻訳済みです。もう一度翻訳すると Soniox に再送信され（再度課金）、現在の文字記録が置き換わります。続けますか？',
    en: 'This meeting has already been translated. Translating again resubmits it to Soniox (billed again) and replaces the current transcript. Continue?',
  },
  'delete.fail': { zh: '没删掉：{e}', ja: '削除できません：{e}', en: 'Could not delete: {e}' },
  'retitle.fail': { zh: '名称没改成：{e}', ja: '名前を変更できません：{e}', en: 'Could not rename: {e}' },
  'refine.desc': { zh: '用整段录音重新转写：更准，并区分说话人。', ja: '録音全体をもう一度文字起こしします。精度が上がり、話者も区別されます。', en: 'Re-transcribes the whole recording: more accurate, with speakers separated.' },
  'refine.noKey': { zh: '没有 Soniox Key，不能精修。先在设置里填上。', ja: 'Soniox の Key がないため精修できません。設定で入力してください。', en: 'No Soniox key, cannot refine. Enter one in Settings first.' },
  'refine.busy': { zh: '这场会议正在精修中。', ja: 'この会議は精修中です。', en: 'This meeting is already being refined.' },
  'refine.notEnded': { zh: '会议还没结束。', ja: '会議がまだ終了していません。', en: 'The meeting has not ended yet.' },
  'refine.progress': { zh: '精修：{s}', ja: '精修：{s}', en: 'Refine: {s}' },
  'stage.upload': { zh: '上传音频', ja: '音声をアップロード', en: 'uploading audio' },
  'stage.queued': { zh: '排队中', ja: '待機中', en: 'queued' },
  'stage.processing': { zh: '转写中', ja: '文字起こし中', en: 'transcribing' },
  'stage.fetch': { zh: '取结果', ja: '結果を取得', en: 'fetching result' },
  'stage.cleanup': { zh: '清理', ja: '後片付け', en: 'cleaning up' },
  'refine.done': { zh: '精修完成：{n} 段、{s} 个说话人。编号已重排，请重新起名。', ja: '精修完了：{n} 発言、話者 {s} 人。番号が振り直されたので名前を付け直してください。', en: 'Refined: {n} utterances, {s} speakers. Numbering was reset; please name speakers again.' },
  'refine.fail': { zh: '精修失败：{e}', ja: '精修できません：{e}', en: 'Refine failed: {e}' },
  'async.fail': { zh: 'Soniox 转写失败：{e}', ja: 'Soniox の文字起こしに失敗：{e}', en: 'Soniox transcription failed: {e}' },
  'async.timeout': { zh: 'Soniox 转写超过 30 分钟没完成', ja: 'Soniox の文字起こしが 30 分経っても終わりません', en: 'Soniox transcription did not finish within 30 minutes' },
  'seconds': { zh: '{n} 秒', ja: '{n} 秒', en: '{n} s' },

  // ── 导出 ──
  'export.noAudio': { zh: '这场会议没有保存的音频', ja: 'この会議には保存された音声がありません', en: 'No saved audio for this meeting' },
  'export.cancelled': { zh: '已取消', ja: 'キャンセルしました', en: 'cancelled' },
  'export.unavailable': { zh: '分享和下载都不可用：{e}', ja: '共有もダウンロードもできません：{e}', en: 'Neither share nor download is available: {e}' },
  'export.fail': { zh: '导出失败：{e}', ja: 'エクスポート失敗：{e}', en: 'Export failed: {e}' },
  'export.dev': { zh: '已写到电脑：{p}', ja: 'PC に書き出しました：{p}', en: 'Written to the computer: {p}' },
  'export.shared': { zh: '已交给系统分享面板。', ja: '共有シートに渡しました。', en: 'Handed to the system share sheet.' },
  'export.download': { zh: '已开始下载。', ja: 'ダウンロードを開始しました。', en: 'Download started.' },
  'export.android': { zh: 'Android 版 Even App 暂时不让插件保存或分享文件', ja: 'Android 版 Even App では、まだプラグインからファイルを保存・共有できません', en: "the Even App on Android doesn't let plugins save or share files yet" },
  'export.ready': { zh: '文件准备好了。', ja: 'ファイルの準備ができました。', en: 'The file is ready.' },
  'export.shareNow': { zh: '分享', ja: '共有', en: 'Share' },
  'export.copiedInstead': { zh: 'Android 版 Even App 无法保存文件，已把逐字稿文字复制到剪贴板，可以粘贴到邮件或笔记里。', ja: 'Android 版 Even App ではファイルを保存できないため、文字起こしをクリップボードにコピーしました。メールやメモに貼り付けてください。', en: "The Even App on Android can't save files, so the transcript text was copied to the clipboard. Paste it into an email or a notes app." },
  /** txt 里每行的固定前缀，给 LLM / 人看的 */
  // ── Android：文件交给伴侣 App「Meeting Notes Saver」存（storage/companion.ts）。App 的名字不翻译 ──
  'companion.title': { zh: 'Android 上保存文件', ja: 'Android でのファイル保存', en: 'Saving files on Android' },
  'companion.hint': {
    zh: 'Android 版 Even App 自己存不了文件。装上伴侣应用 Meeting Notes Saver 之后，「导出记录」「导出音频」会把文件保存到手机的 Download/MeetingNotes；没装的话，「导出记录」改为复制文字。',
    ja: 'Android 版 Even App だけではファイルを保存できません。コンパニオンアプリ「Meeting Notes Saver」を入れると、「記録を書き出す」「音声書き出し」でファイルがスマホの Download/MeetingNotes に保存されます。入れていない場合、「記録を書き出す」はテキストのコピーになります。',
    en: 'The Even App on Android cannot save files by itself. With the companion app Meeting Notes Saver installed, "Export record" and "Export audio" save the file to Download/MeetingNotes on your phone. Without it, "Export record" copies the text instead.',
  },
  'companion.saved': { zh: '已保存到手机：{p}', ja: 'スマホに保存しました：{p}', en: 'Saved to your phone: {p}' },
  'companion.sent': { zh: '已发给 Meeting Notes Saver，到 Download/MeetingNotes 里看看文件。', ja: 'Meeting Notes Saver に送りました。Download/MeetingNotes を確認してください。', en: 'Sent to Meeting Notes Saver. Look for the file in Download/MeetingNotes.' },
  'companion.missing': { zh: '要把文件存到手机，请先安装伴侣应用 Meeting Notes Saver 并打开一次。', ja: 'ファイルをスマホに保存するには、コンパニオンアプリ「Meeting Notes Saver」をインストールして一度開いてください。', en: 'To save files to your phone, install the companion app Meeting Notes Saver and open it once.' },
  'companion.timeout': { zh: 'Meeting Notes Saver 60 秒没有回应', ja: 'Meeting Notes Saver から 60 秒間応答がありません', en: 'no answer from Meeting Notes Saver in 60 s' },
  'tx.src': { zh: '原文', ja: '原文', en: 'Original' },
  'tx.dst': { zh: '译文', ja: '訳文', en: 'Translation' },

  // ── 存储 / 编码 ──
  'opus.unsupported': { zh: '这个 WebView 的 AudioEncoder 不支持 opus', ja: 'この WebView の AudioEncoder は opus 非対応', en: 'AudioEncoder in this WebView does not support opus' },
  'store.writeFail': { zh: 'SDK 存储写入失败：{k}', ja: 'SDK ストレージへの書き込み失敗：{k}', en: 'SDK storage write failed: {k}' },
  'store.missingPart': { zh: '录音数据缺了一片：{k}', ja: '録音データの一部が欠落：{k}', en: 'A piece of the recording is missing: {k}' },

  // ── Soniox 连接 ──
  'sx.badKey': { zh: 'Key 无效', ja: 'Key が無効', en: 'invalid key' },
  'sx.noPermission': { zh: 'Key 没有实时转写权限', ja: 'Key にリアルタイム文字起こしの権限がない', en: 'key lacks real-time permission' },
  'sx.budget': { zh: 'Soniox 余额/预算用完', ja: 'Soniox の残高/予算切れ', en: 'Soniox balance/budget exhausted' },
  'sx.invalid': { zh: '配置被拒（invalid_request）', ja: '設定が拒否された（invalid_request）', en: 'config rejected (invalid_request)' },
  'sx.maxDuration': { zh: '到 300 分钟上限，换段', ja: '300 分の上限、セッション切替', en: '300-minute limit, new session' },
  'sx.tempKey': { zh: '临时 Key 过期', ja: '一時 Key の期限切れ', en: 'temporary key expired' },
  'sx.limit': { zh: '并发/配额受限，稍后重试', ja: '同時接続/割当の制限、後で再試行', en: 'rate/quota limited, retrying' },
  'sx.other': { zh: '{e} 错误，重连中', ja: '{e} エラー、再接続中', en: '{e} error, reconnecting' },
  'sx.network': { zh: '网络', ja: 'ネットワーク', en: 'network' },
  'sx.connectFail': { zh: '连不上：{e}', ja: '接続できません：{e}', en: 'cannot connect: {e}' },
  'sx.closed': { zh: '连接断开（{c}）', ja: '接続が切れた（{c}）', en: 'disconnected ({c})' },
  'mic.openFail': { zh: '麦克风打不开（{m}）', ja: 'マイクを開けません（{m}）', en: 'cannot open microphone ({m})' },

  // ── 眼镜 ──（只用汉字 / ASCII / ■ □ | !）
  'g.ended': { zh: '□ 已结束', ja: '□ 終了', en: '□ Ended' },
  'g.recOnly': { zh: '只录音，不显示字幕', ja: '録音のみ 字幕なし', en: 'Recording only, no captions' },
  'g.endedRecOnly': { zh: '只录了音 · 已保存到手机，可在「会议记录」里精修或翻译', ja: '録音のみ · スマホに保存済み。「会議記録」から精修・翻訳', en: 'audio only · saved on the phone; open "Transcript" to refine or translate' },
  'g.endedBody': { zh: '{n} 段记录 · 已保存到手机，可在「会议记录」查看、导出', ja: '{n} 発言 · スマホに保存済み。「会議記録」から閲覧・書き出し', en: '{n} utterance(s) · saved on the phone; open "Transcript" to view or export' },
  'g.longPressNew': { zh: '长按开始新会议', ja: '長押しで新しい会議', en: 'Long-press to start a new meeting' },
  'g.rec': { zh: '■ REC', ja: '■ REC', en: '■ REC' },
  'g.paused': { zh: '|| 已暂停', ja: '|| 一時停止', en: '|| Paused' },
  'g.holdResume': { zh: '长按继续', ja: '長押しで再開', en: 'long-press to resume' },
  'g.idle': { zh: '□ 待机  长按开始录音', ja: '□ 待機  長押しで録音開始', en: '□ Idle  Long-press to record' },
  'g.reconnecting': { zh: '! 重连中', ja: '! 再接続中', en: '! Reconnecting' },
  'g.resumed': { zh: '! 已续录', ja: '! 再開しました', en: '! Resumed' },
  'g.silence': { zh: '! 无人声，字幕已暂停', ja: '! 無音のため字幕を停止', en: '! No voice, captions paused' },
  'g.stillMeeting': { zh: '! 还在开会吗？', ja: '! まだ会議中？', en: '! Still meeting?' },
  'g.demoRestart': { zh: '! 演示从头再来', ja: '! デモを最初から', en: '! Demo restarting' },
  'menu.switchMic': { zh: '切换麦克风', ja: 'マイク切替', en: 'Switch mic' },
  'menu.start': { zh: '开始会议', ja: '会議を開始', en: 'Start meeting' },
  'menu.stop': { zh: '结束会议', ja: '会議を終了', en: 'Stop meeting' },

  // ── 抓要点（AI）──
  'ai.title': { zh: '抓要点（AI）', ja: '要点の抽出（AI）', en: 'Key facts (AI)' },
  'ai.hint': {
    zh: '会议中在眼镜上单击（或按手机上的「要点」），把最近十分钟的逐字稿发给 AI，只提取数字、日期、人名、决定和待办，显示在眼镜上；再单击一次关闭。Claude 或 OpenAI 二选一，用你自己的 Key，按各家用量计费；Key 只存在这台手机上。不填 Key 就是原来的行为（单击切换原文显示）。',
    ja: '会議中にグラスをタップ（またはスマホの「要点」）すると、直近 10 分の文字起こしを AI に送り、数字・日付・人名・決定事項・やることだけを取り出してグラスに表示します。もう一度タップで閉じます。Claude か OpenAI のどちらかを自分の Key で使い、各社の利用料金はご自身に課金されます。Key はこのスマホにだけ保存。Key を入れなければ従来どおり（タップで原文表示の切替）。',
    en: 'During a meeting, tap the glasses (or the "Facts" button on the phone) to send the last ten minutes of transcript to an AI that pulls out only numbers, dates, names, decisions and action items, shown on the glasses; tap again to close. Claude or OpenAI, with your own key, billed by that provider; the key is stored only on this phone. Without a key, a tap toggles the original text as before.',
  },
  'ai.provider': { zh: '用哪家', ja: '利用するサービス', en: 'Provider' },
  'ai.model': { zh: '模型', ja: 'モデル', en: 'Model' },
  'ai.btn': { zh: '要点', ja: '要点', en: 'Facts' },
  'ai.who': { zh: 'AI 抓到的要点', ja: 'AI が抽出した要点', en: 'Key facts from the AI' },
  'ai.thinking': { zh: 'AI 读稿中…', ja: 'AI が読んでいます…', en: 'AI reading…' },
  'ai.writing': { zh: 'AI 整理中…', ja: 'AI がまとめています…', en: 'AI writing…' },
  'ai.timing': { zh: '{m} · 首字 {f} 秒，写完 {t} 秒', ja: '{m} · 最初の文字まで {f} 秒、完了まで {t} 秒', en: '{m} · first text {f}s, done {t}s' },
  'ai.noKey': { zh: '要抓要点先在设置的「抓要点（AI）」里填 Claude 或 OpenAI 的 Key。', ja: '要点を抽出するには、設定の「要点の抽出（AI）」で Claude か OpenAI の Key を入力してください。', en: 'To extract key facts, enter a Claude or OpenAI key under "Key facts (AI)" in Settings.' },
  'ai.nothing': { zh: '还没有可用的逐字稿。', ja: 'まだ文字起こしがありません。', en: 'No transcript yet.' },
  'ai.busy': { zh: 'AI 还在处理上一次。', ja: 'AI はまだ前回の処理中です。', en: 'The AI is still working on the previous request.' },
  'ai.modelSwitched': { zh: '原来选的 AI 模型「{from}」已经停用，已自动换成「{to}」。可以在设置里另选。', ja: '選択していた AI モデル「{from}」は提供終了のため、「{to}」に切り替えました。設定で変更できます。', en: 'The AI model "{from}" is no longer available, so it was switched to "{to}". You can pick another in Settings.' },
  'ai.err.auth': { zh: 'AI 的 Key 无效或没有权限', ja: 'AI の Key が無効、または権限がありません', en: 'AI key is invalid or lacks permission' },
  'ai.err.rate': { zh: 'AI 限流了，稍后再试', ja: 'AI のレート制限です。しばらくしてからお試しください', en: 'AI rate limit reached, try again shortly' },
  'ai.err.net': { zh: '连不上 AI（{e}）', ja: 'AI に接続できません（{e}）', en: 'Cannot reach the AI ({e})' },
  'ai.err.refusal': { zh: 'AI 没有处理这段内容', ja: 'AI はこの内容を処理しませんでした', en: 'The AI declined to process this' },
  'ai.err.billing': { zh: '{p} 余额不足，请到控制台充值', ja: '{p} のクレジット残高が不足しています。コンソールでチャージしてください', en: '{p} credit balance is too low. Add credits in its console' },
  'ai.err.other': { zh: 'AI 出错：{e}', ja: 'AI でエラー：{e}', en: 'AI error: {e}' },
  'g.ai.thinking': { zh: '> AI 读稿中', ja: '> AI 読み込み中', en: '> AI reading' },
  'g.ai.writing': { zh: '> AI 整理中', ja: '> AI まとめ中', en: '> AI writing' },
  'g.ai.done': { zh: '> 要点', ja: '> 要点', en: '> Facts' },
  'g.ai.fail': { zh: '> AI 出错', ja: '> AI エラー', en: '> AI error' },
  'g.ai.close': { zh: '单击关闭', ja: 'タップで閉じる', en: 'Tap to close' },
  'g.ai.next': { zh: '下滑翻页', ja: '下へで次', en: 'Swipe for more' },
  'g.ai.nothing': { zh: '! 还没有逐字稿', ja: '! まだ文字起こしがありません', en: '! No transcript yet' },

}

/** 只给测试用（test/ko-keys.mjs 拿它对韩语表的键和占位符） */
export { D as TABLE }

let current: Lang = 'zh'

export function getLang(): Lang { return current }
export function setLang(l: Lang): void {
  current = l
  if (typeof document !== 'undefined') document.documentElement.lang = l
}

export function detectLang(): Lang {
  const l = (typeof navigator !== 'undefined' && (navigator.languages?.[0] ?? navigator.language) || '').toLowerCase()
  if (l.startsWith('ja')) return 'ja'
  if (l.startsWith('zh')) return 'zh'
  if (l.startsWith('ko')) return 'ko'
  return 'en'
}

/** 'auto' → 手机语言 */
export function resolveLang(setting: string | undefined): Lang {
  return (LANGS as string[]).includes(setting ?? '') ? (setting as Lang) : detectLang()
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const row = D[key]
  let s = !row ? key : current === 'ko' ? KO[key] ?? row.en : row[current]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  // 英语复数：表里写「(s)」，按 {n} 决定留不留；中日文没有复数，表里不写 (s)
  if (vars && 'n' in vars) s = s.split('(s)').join(Number(vars.n) === 1 ? '' : 's')
  return s
}

/** 「人物N」 */
export const person = (n: number) => t('person', { n })
