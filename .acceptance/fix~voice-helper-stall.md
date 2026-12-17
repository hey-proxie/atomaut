The voice listener notices when the helper's stream stays open but carries no audio, and asks for it again.

What happened (2026-12-16 and 2026-12-17, the owner's MacBook, `capture: "helper"`): twice the helper stayed connected to the listener at 0% CPU, sending no frames. The listener only reacts to a closed stream or to digital zeros, so it waited. Voice was deaf until the helper was killed by hand. The second time came right after the board's self-update restarted the listener. A restart of the listener alone did not reproduce it (helper stayed at ~10% CPU). The system logs for the window were gone, so the trigger is unproven. An audio hardware change stops AVAudioEngine, and the helper's `isCapturing` flag then stays set over a stopped engine. This change closes the listener's side: whatever stops the frames, it no longer waits.

The acceptance criteria, and the test that proves each:

- Listener: a helper that sends no chunk for `stallMs` (3 s by default) has its stream closed, and is asked again after `RESTART_AFTER_MS`, logging `voice: the voice helper sent no audio for <n> s; starting it again in 1 s`: `a helper that sends nothing at all for the stall time is asked again ...` (`plugins/voice/capture.test.ts`).

The helper's side (reopening the engine when a capture finds it stopped, and after an audio hardware change) is a separate pull request, `fix/voice-helper-reopen-engine`, so that this one is judged on its own tests.

Mutation: removing `untilStalled` from the helper recorder leaves the listener waiting on the open stream, and the capture test times out.

Consumer declaration: `Capture` gains an optional `stallMs`; no caller passes it but tests.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/capture.test.ts
```
