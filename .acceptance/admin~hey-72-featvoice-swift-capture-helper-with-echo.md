HEY-72: the voice plugin can record and play through a signed Swift helper, `VoiceHelper.app`, whose `AVAudioEngine` voice processing removes the plugin's own speech from the microphone on speakers; barge-in and "stop" work over a reply.

Every line of the plugin's side is under test without a Mac or a microphone: the helper is a fake, a real Unix socket server in the test's temporary directory that records each request and serves scripted frames (`plugins/voice/fake-helper.ts`), and `build.sh` runs against stand-ins for `swiftc`, `codesign` and `shasum`.

The acceptance criteria, and the test that proves each:

- Given a reply is playing on the speakers, when the plugin is listening, then it does not take its own speech as input. On the plugin's side: with `capture: "helper"` every reply goes to the helper's `play` and every earcon to its `play-file`, and no `ffplay`, `afplay` or `ffmpeg` is started (`a reply is streamed to the helper as raw PCM ...`, `an earcon is a system sound the helper plays by path ...`, `plugins/voice/helper-send.test.ts`); frames come from the helper's `capture` stream (`HEY-72: with the voice helper the frames are its capture stream ...`, `plugins/voice/capture.test.ts`; `the listener hears from the helper's capture stream, not from ffmpeg ...`, `helper-send.test.ts`); and echo below the raised threshold over playback is not taken as input (`what the reply itself leaves in the microphone, under the raised threshold, is not taken as input`, `helper-send.test.ts`). The cancellation itself is Apple's, and is the After-merge check on the person's Mac.
- When the person says a stop phrase over the reply, playback stops: `HEY-72 barge-in: a stop phrase said over the reply, long enough to cut it, also sends the stop intent, awake or asleep` and `... shorter than 300 ms is still a stop` (`plugins/voice/listen.test.ts`), `a stop phrase over the reply stops it and sends the stop intent` (`helper-send.test.ts`, which reaches the fake helper's `stop`).
- When the person talks over the reply, playback stops: `HEY-72 barge-in: talking over a playing reply for 300 ms cuts it at once, before the utterance ends, and sends no stop intent`, `270 ms is not enough`, and `the ticket's number, 300 ms ...` (`listen.test.ts`); `a person who talks over the reply stops it, without waiting for the utterance to end, and the liaison is not interrupted` (`helper-send.test.ts`).
- Done-when, before merge: the helper's source (`plugins/voice/helper/VoiceHelper.swift`, `Info.plist`, `VoiceHelper.entitlements`), its build and signing step (`build.sh`, proven by `plugins/voice/helper.test.ts`: it signs ad hoc with the hardened runtime, the entitlements and the bundle id, refuses a machine that is not a Mac or has no swiftc, and does nothing when nothing changed) and the plugin's use of it are in the repository; `.github/workflows/voice-helper.yml` compiles and signs it on macOS for a pull request that touches the helper; the docs cover the build and the one grant (the README section below, which the block greps).

Not checked here, and checked by nothing yet: that the Swift compiles (a Linux worker cannot; the `voice-helper` workflow does it on macOS for this pull request), that voice processing cancels the echo on the person's speakers, that macOS prompts for `VoiceHelper` and keeps the grant, and that `open` starts the helper from the launchd listener. That is the ticket's after-merge check, on the person's Mac: build and sign the helper, grant the microphone once, then check on speakers that there is no feedback loop and that stop and barge-in work.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice
sh -n plugins/voice/helper/build.sh
grep -q 'build.sh' plugins/voice/README.md && grep -q 'VoiceHelper.app' plugins/voice/README.md && grep -q 'Privacy & Security › Microphone' plugins/voice/README.md
```
