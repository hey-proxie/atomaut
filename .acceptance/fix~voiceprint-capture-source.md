A voiceprint enrolled through one capture is no longer used by a listener that hears through another, so it can't lock out the person it was enrolled for.

What happened (2026-12-17, the owner's MacBook): the voiceprint was enrolled through ffmpeg, before `capture: "helper"` was turned on. Through the echo-cancelling helper, the owner's own speech scored 0.11 on average (345 utterances, highest 0.35) against the 0.35 threshold. Nearly everything was dropped as "not the enrolled voice", including "hey Claude", so after a stop the listener could never be woken.

The acceptance criteria, and the test that proves each:

- `writeVoiceprint` records the capture, and `enrol-command.ts` passes `helper` for `--helper` and `ffmpeg` otherwise: `a voiceprint is written and read back ...` (`plugins/voice/voiceprint.test.ts`).
- A voiceprint with no capture recorded counts as `ffmpeg`, the only enrolment that existed before: `a voiceprint kept before the capture was recorded counts as recorded through ffmpeg ...` (`plugins/voice/voiceprint.test.ts`).
- With the voiceprint on and a print from another capture, `voiceMatchFor` returns no match and logs exactly one line naming both captures and the enrol command to run. With the voiceprint off it reads nothing and logs nothing: `a voiceprint recorded through another capture than the listener's is set aside ...` (`plugins/voice/index.test.ts`).

Mutation: making `voiceMatchFor` ignore the capture builds a `VoiceMatch`, so the test's `{}` assertion fails (or sherpa-onnx refuses to load the stand-in model). Dropping `capture` from `writeVoiceprint` turns the voiceprint test red.

Consumer declaration: none outside the voice plugin; `voiceMatchOf` is replaced by `voiceMatchFor`, and nothing else imports it.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/voiceprint.test.ts plugins/voice/index.test.ts plugins/voice/enrol.test.ts plugins/voice/listen-voiceprint.test.ts
```
