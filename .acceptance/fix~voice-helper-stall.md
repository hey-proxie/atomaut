The voice listener recovers by itself when the helper's stream stays open but carries no audio.

What happened (2026-12-16 and 2026-12-17, the owner's MacBook, `capture: "helper"`): twice the helper stayed connected to the listener at 0% CPU, sending no frames. The listener only reacts to a closed stream or to digital zeros, so it waited. Voice was deaf until the helper was killed by hand. The second time came right after the board's self-update restarted the listener. A restart of the listener alone did not reproduce it (helper stayed at ~10% CPU). The system logs for the window were gone, so the trigger is unproven. An audio hardware change stops AVAudioEngine, and the helper's `isCapturing` flag then stays set over a stopped engine. That is the mechanism these changes close from both sides.

The acceptance criteria, and the test that proves each:

- Listener: a helper that sends no chunk for `stallMs` (3 s by default) has its stream closed, and is asked again after `RESTART_AFTER_MS`, logging `voice: the voice helper sent no audio for <n> s; starting it again in 1 s`: `a helper that sends nothing at all for the stall time is asked again ...` (`plugins/voice/capture.test.ts`).
- Helper: `add` stops and reopens the capture when `isCapturing` is set but the engine is not running, and an `AVAudioEngineConfigurationChange` observer reopens it (off the posting thread) while anybody records: `a capture that finds the engine stopped under it opens the microphone again ...` (`plugins/voice/helper.test.ts`). This reads the Swift source, as the other helper checks do. The runtime engine needs a live macOS audio session with the microphone grant, which CI cannot give (decided for the helper on HEY-144).
- The Swift compiles: the `voice-helper` workflow builds it on macOS, and `swiftc -parse` runs below where `swiftc` exists. Built and installed from this branch on the owner's MacBook Pro (macOS 27.2): the helper came up at ~16% CPU, the listener reported `hearing`, and the microphone grant carried over.

Mutation: removing `untilStalled` from the helper recorder leaves the listener waiting on the open stream, and the capture test times out. Removing either Swift change turns the source test red.

Consumer declaration: `Capture` gains an optional `stallMs`; no caller passes it but tests.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/capture.test.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
