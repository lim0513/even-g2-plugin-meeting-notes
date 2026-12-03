# Privacy Policy and Terms of Use — Meeting Notes

Last updated: 2026-10-03

Meeting Notes records meetings through the Even G2 glasses (or the phone)
and, if you provide your own Soniox API key, shows live transcription and
translation on the glasses. The developer operates no server and receives no
data from this app. Installing or using the app means accepting this document.

---

## Privacy

### What the app stores

All of the following is stored **on your phone only**, in the storage area the
Even app gives to this package:

- Your Soniox API key, so you do not have to retype it.
- Your Claude and/or OpenAI API key, if you choose to enter one for the optional
  key-facts feature.
- Your settings: translation target, language hints, microphone choice, display
  options, interface language, and the meeting-context text you entered (terms,
  fixed translations, general info, background text).
- For each meeting: the audio recording (Opus), the transcript (original text,
  translation, speaker labels and any speaker names you typed), title, time and
  duration.

Nothing is stored anywhere else. Uninstalling the app removes all of it.
Delete a single meeting from the list at any time; this removes its recording
and transcript.

### What the app sends, and to whom

The app contacts exactly one third party, and only when you have entered a
Soniox API key:

- **stt-rt.soniox.com** — while captions are on, the meeting audio is streamed
  to Soniox in real time for transcription and translation, together with the
  context text you entered for that meeting.
- **api.soniox.com** — when you tap "Refine", the meeting's audio file is
  uploaded to Soniox for a higher-accuracy transcription. The uploaded file and
  the job are deleted from Soniox as soon as the result has been fetched.

Soniox processes this data under its own terms and privacy policy
(https://soniox.com). You are the Soniox customer; the developer has no access
to your Soniox account or to anything you send there.

Without an API key the app records audio locally and sends nothing anywhere.

**Optional key facts (AI).** If, and only if, you enter a Claude or OpenAI API
key in Settings, a tap on the glasses during a meeting (or the "Facts" button on
the phone, or "Key facts" in a transcript) sends text to one further service —
whichever you selected:

- **api.anthropic.com** (Anthropic's Claude API) or **api.openai.com** (OpenAI's
  API) — the transcript text of the last ten minutes of the meeting (or the whole
  transcript, from the transcript screen), at most a few thousand characters,
  never audio. The service returns a short list of numbers, dates, names,
  decisions and action items, which the app displays. Nothing is sent unless you
  tap.

Anthropic and OpenAI process this data under their own terms and privacy
policies (https://www.anthropic.com, https://openai.com). You are their
customer; the developer has no access to your accounts there or to anything you
send. Leave both keys empty and neither service is ever contacted.

There is no analytics, no telemetry, no crash reporting, no advertising and no
third-party service other than those named above. Nothing is sent to the developer.

### Permissions

- **Glasses microphone** — records the meeting through the G2 microphones
  (default).
- **Phone microphone** — alternative input for large rooms; used only when you
  select it.
- **Network** — restricted to the two Soniox hosts above and, only if you enter
  the corresponding key, the Anthropic or OpenAI host above. The app never
  contacts any other host.

No other permission is requested or used: no camera, no photo library, no
location, no contacts, no push notifications.

### Recording other people

You are responsible for complying with the laws and the workplace rules that
apply to recording and transcribing conversations where you are. Tell the
participants that the meeting is being recorded and, if captions are on, that
the audio is processed by Soniox. The app shows this reminder before every
recording.

---

## Terms of Use

### No affiliation

This app is an independent project. It is not affiliated with, endorsed by or
supported by Soniox, Inc. or Even Realities. "Soniox" names the service the app
sends audio to.

### Your responsibilities

- You provide the Soniox API key and pay for your Soniox usage.
- You are responsible for the device the app is installed on. Anyone with access
  to the unlocked phone can play the recordings and read the transcripts stored
  by the app, and can use the stored API key.
- You are responsible for obtaining any consent required to record and
  transcribe the people in the room.
- Export what you need after each meeting. The developer cannot recover
  recordings or transcripts that were deleted, lost with the phone, or removed
  by uninstalling.

### Accuracy

Transcription, speaker separation and translation are produced automatically
and contain errors. Do not rely on them where accuracy matters without checking
against the recording.

### No warranty

The app is provided "as is", without warranty of any kind. To the extent
permitted by law the developer is not liable for any loss arising from its use,
including Soniox charges, lost recordings, or consequences of inaccurate
captions.

### Changes

This document may be updated with new versions of the app. The current version
is shown on the app's store page.
