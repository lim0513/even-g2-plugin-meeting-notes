# meeting-notes

在 Even G2 上看会议的实时字幕（原文 + 译文，Soniox 自动识别 60 种语言，译成手机语言），同时把整场会议录下来，会后精修、出纪要。最初是为日语会议做的。

**设计书**：`DESIGN.md`（同目录）。本 README 只写运行相关。

## 现在能做什么（2026-10-02）

开发期可在 `apps/meeting-notes/.env.local` 写 `VITE_SONIOX_KEY=...`（不进版本库，`vite build` 时整段摇掉），省得每次在模拟器里手输。

| 模块 | 状态 |
|---|---|
| 录音：麦克风 → 实时 Opus → 每 60 秒落一段到 **SDK 存储**（真机浏览器存储不跨启动）；冷启动自动续录；会议列表；导出 ogg | ✓ 模拟器验证通过 |
| 眼镜显示：原文 3 行 + 译文 6 行（设置里可选精简：1 + 3 行、靠屏幕上边）、「人物N：」（开关只管眼镜，手机页面和导出一直带）、长按暂停、单击原文开关 | ✓ |
| 眼镜电量：顶栏右端常显（85%，充电中 85%+，≤20% 变 ! 15% 并加亮），20%／10% 时手机提醒一次。熄屏用系统自带的（0.4.11 起去掉了菜单里的「熄屏／点亮」） | 电量读数模拟器硬编码 100%，真机待验 |
| 会中拍照：录音画面「拍照」，缩成 JPEG（长边 1280）存进这场会议（`mn.photo.<id>.<seq>`），按录音时间点在逐字稿里插一条标记；不解析、不上传。回看页点小图放大、可加标注、可分享。会后纪要做起来时按时间点喂给 AI | ✓ 模拟器 |
| 手机端：设置面板、开始录音（标题 + 本次会议背景四项）、会议列表、录音中画面、文字记录回看（复制 / 导出 txt）、说话人改名 | ✓ |
| Soniox 实时转写（`src/soniox.ts`） | ✓ 填了 Key 就走真连接（模拟器 + 真 Key 验证通过）。没 Key 且 `npm run dev` 时跑 `src/demo-feed.ts` 的假推送 |
| 会后精修 / LLM 翻译 / 纪要 | ✗ |

## 跑起来

```
npm run sim -- meeting-notes 9897
```

模拟器会用电脑的默认麦克风喂 `audioEvent`（`--aid <设备>` 可指定）。眼镜上**长按**开始录音，再长按暂停/继续；菜单里「结束会议」。

## 文件

```
src/main.ts            建页、渲染、手势、录音控制的接线
src/layout.ts          眼镜容器布局与折行（不依赖 SDK）
src/core/tokens.ts     Soniox 响应 → 逐字稿
src/core/wav.ts        PCM 工具：WAV 头、RMS、payload 归一化
src/recorder.ts        录音器（开麦、分块、续录）
src/soniox.ts          Soniox WebSocket 会话（推流、积压、keepalive、重连、换段）
src/storage/sdkstore.ts SDK 存储封装：JSON + 分片 base64 二进制
src/storage/meetings.ts 会议索引 / 音频段 / 逐字稿 / 进行中标记
src/storage/opus.ts    WebCodecs 流式 Opus 编码 + Ogg 封装
src/storage/export.ts  拼 ogg / 记录 Word（docx.ts，照片内嵌）→ 分享面板 / 下载
src/storage/transcript.ts 逐字稿存取、纯文本导出、复制
src/kv.ts              SDK 键值存储封装（超时 + 开发期兜底）
src/languages.ts       Soniox 支持的 60 种语言表、语言码解析
src/settings.ts        用户设置（翻译目标默认跟手机语言）
src/ui.ts              手机端界面
src/demo-feed.ts       开发期假 Soniox
```

## 真机上要验的（模拟器验不了）

- SDK 存储的总容量上限（自检只测了 5 MB；一小时会议约 10 MB）
- 导出（Web Share / 下载）哪条路通（txt 分享面板已验证能弹）
- `■` `|` `!` 和中文字形覆盖
- 锁屏 5 分钟后录音是否还在（要用 Beta Testing 装）
