# Meeting Notes

Live meeting captions and a full recording on [Even Realities G2](https://www.evenrealities.com/) smart glasses.

The glasses record the room, [Soniox](https://soniox.com/) transcribes the speech in real time, and the original text plus its translation scroll on the display, labelled by speaker. Afterwards you review the transcript on the phone, name the speakers, and export the record or the audio.

- **Captions and translation while the meeting runs.** Any spoken language is recognised; translate into one of 60 languages, or show the original only.
- **The whole meeting is recorded.** Audio is compressed as it is recorded (about 7 MB per hour) and kept on the phone. Without a Soniox key the plugin still records; it just shows no captions.
- **Speakers are told apart.** Lines are labelled "Speaker 1", "Speaker 2"; on the phone you can tap a label and type the real name.
- **Refine after the meeting.** One tap sends the recording to Soniox again for a more accurate transcript with speakers separated.
- **Key facts on a tap (optional).** With your own Claude or OpenAI API key, a tap on the glasses sends the last ten minutes of transcript to the AI, which pulls out only numbers, dates, names, decisions and action items.
- **Photos during the meeting.** A picture of a whiteboard or slide is saved with the meeting and placed in the transcript at the moment it was taken.
- **Export.** The record as a Word file on iPhone or an HTML file on Android, the audio as `.ogg`, or the transcript as text on the clipboard.
- Interface in 中文, 日本語, English and 한국어 (beta).

Summaries and other work after the meeting are left to a general AI tool: export the record and give it to the assistant you already use.

## What you need

- Even Realities G2 glasses and the Even App (2.2.10 or later).
- Your own Soniox API key from [console.soniox.com](https://console.soniox.com/), for captions. Usage is billed to your Soniox account. This project runs no server.
- On Android, the companion app [Meeting Notes Saver](https://github.com/lim0513/even-g2-meeting-notes-saver) if you want exported files saved to the phone. The Even App on Android gives plugins no way to save or share a file; without the companion app, "Export record" copies the text instead.

## Using it

On the glasses:

| Gesture | Action |
|---|---|
| Long-press | Start recording, pause, resume |
| Tap | Key facts from the AI (only with a Claude or OpenAI key set); tap again to close |
| Menu | Switch microphone, stop the meeting |

The display shows three lines of the original and six lines of translation. With "Fewer caption lines" on in the settings it shows one line of the original and three of translation at the top of the display, which leaves the rest clear when you talk to someone face to face. "Label speakers" turns the "Speaker 1:" prefix on the glasses on or off; the phone page, the record and the exports always keep the speakers. The header shows the recording state (`■ REC`, `|| Paused`) and the glasses battery.

On the phone (the plugin page inside the Even App) you start a meeting, optionally with a title and context for recognition: rare names and terms, fixed translations, and background text. During the meeting the page shows the transcript as it grows. Afterwards each meeting has its transcript, the audio player, and the buttons "Export record", "Export audio", "Copy text" and "Refine".

Recordings and transcripts are stored inside the Even App and are readable only by this plugin. Uninstalling the plugin deletes them, so export after each meeting.

## Development

This is an npm workspace. The Even Hub CLI and simulator are installed at the repository root; the app lives in `apps/meeting-notes`, and the layer it shares with the author's other plugins in `packages/even-kit`. Node 20 LTS or 22+ is required.

```bash
npm install

npm run sim -- meeting-notes 9897       # dev server + simulator, automation API on port 9897
npm run build -w meeting-notes          # type-check and build
npm test -w meeting-notes               # checks on the interface strings
npm run release -w meeting-notes        # bump the patch version, build, and pack out.ehpk
node scripts/eh.mjs qr meeting-notes    # sideload to real glasses over the LAN
```

Put `VITE_SONIOX_KEY=...` in `apps/meeting-notes/.env.local` to avoid typing the key into the simulator. `.env.local` is git-ignored. Without a key, the dev server plays scripted fake captions.

`/ui-test.html?view=home|live|detail` on the dev server shows the phone page in each state without the glasses bridge.

`node scripts/shot.mjs 9897 shot.png` captures the glasses display composited on black, which is how it looks through the lenses. Add `--raw` for the transparent original that the Even Hub store requires.

## How it is put together

Paths are relative to `apps/meeting-notes` unless they start with `packages/`.

| File | Role |
|---|---|
| `src/main.ts` | Wiring: recording, Soniox session, glasses rendering, input, export |
| `packages/even-kit/src/soniox.ts` | Real-time WebSocket session, reconnects, catch-up |
| `src/core/tokens.ts` | Soniox token stream → transcript utterances |
| `src/recorder.ts` | Microphone capture in chunks, resuming after a restart |
| `src/soniox-async.ts` | The post-meeting refine (Soniox async transcription) |
| `src/layout.ts` | Glasses layout: fixed text containers, line wrapping; no SDK dependency |
| `src/ui.ts` | Phone-side page: meetings, live view, transcript, settings |
| `src/storage/opus.ts` | Streaming Opus encoding with WebCodecs, and the Ogg container |
| `src/storage/meetings.ts`, `sdkstore.ts`, `transcript.ts` | Meetings, audio segments and transcripts in the Even App's storage |
| `src/storage/docx.ts`, `html.ts`, `export.ts`, `share.ts` | Building the exported record and handing it to the phone |
| `src/storage/companion.ts` | Sending a file to Meeting Notes Saver on Android |
| `src/ai.ts` | Key facts: one request to Claude (Anthropic SDK) or OpenAI, streamed back |
| `src/i18n.ts`, `src/i18n-ko.ts` | Interface strings |
| `packages/even-kit/` | Shared layer: storage with timeouts, page creation, input events, PCM tools, language table, battery, image shrinking |
| `store/` | Store listing text, privacy terms, screenshots |

Code comments are mostly in Chinese. `README.md` and `DESIGN.md` inside `apps/meeting-notes` are the author's working notes, also in Chinese, and parts of them describe earlier versions. Some comments refer to notes and sibling projects in the author's private workspace that are not part of this repository.

## Privacy

The app contacts Soniox, and only when you have entered a Soniox key: the meeting audio while captions are on, and the recording again if you tap "Refine". If you add a Claude or OpenAI API key, a tap for key facts sends recent transcript text (no audio) to that provider. See [`apps/meeting-notes/store/privacy-terms-en.md`](apps/meeting-notes/store/privacy-terms-en.md).

## License

MIT. Not affiliated with Even Realities or Soniox.
