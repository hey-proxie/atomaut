The voice helper reopens its audio engine when macOS stopped it, instead of keeping its streams open with no audio.

What happened (2026-12-16 and 2026-12-17, the owner's MacBook, `capture: "helper"`): twice the helper stayed connected at 0% CPU, sending no frames, until it was killed by hand. AVAudioEngine stops when the audio hardware changes. The helper's capture flag then stayed set over a stopped engine: a new client saw it set and never started the engine, and nothing restarted it for the clients already there. The listener's own half (asking again after 3 s with no frames) is #2419, merged.

The decisions of opening and closing the capture now live in `CaptureLifecycle`, apart from the engine they act on. The helper's `--self-test` runs them against a stand-in engine, with no microphone, so they are tested at runtime.

The acceptance criteria, and the test that proves each:

- A client that finds the engine stopped under the capture closes it and opens it again. A second client with the engine running opens nothing more. An audio change that stopped the engine under clients opens it again, but not with the engine running, with no clients left, or with nothing capturing. The last client leaving closes the capture, and a capture that cannot open throws and is not taken as capturing. All of these are checked by `VoiceHelper --self-test`, which runs:
  - in the `voice-helper` workflow, on the app it built on macOS (`The capture lifecycle holds ...` step), and
  - in `the capture lifecycle, run by the helper's own --self-test ...` (`plugins/voice/helper.test.ts`), which compiles the helper and runs it wherever macOS and `swiftc` are. It ran and passed on the owner's MacBook Pro (macOS 27.2).
- The helper's capture goes through that lifecycle (`clientArrived` in `add`, `lastClientLeft` in `remove`, `hardwareChanged` from the `AVAudioEngineConfigurationChange` observer, off the posting thread): `the helper's capture goes through the lifecycle the self-test runs ...` (`plugins/voice/helper.test.ts`).
- The workflow runs the self-test: `the workflow runs the helper's self-test on the app it built` (`plugins/voice/helper.test.ts`).

Mutation, run against the compiled helper: removing `if isCapturing && !isRunning() { shut() }` from `clientArrived` makes `--self-test` exit 5, failing the reopen-on-arrival case among others. Dropping `!isRunning()` from the `hardwareChanged` guard makes it exit 3 (the running-engine, no-clients and nothing-capturing cases). Removing the observer or a lifecycle call from `Audio` turns the wiring test red.

After-merge check, by the repo owner on their MacBook with `capture: "helper"`: with the listener hearing, plug in or unplug headphones (an audio hardware change). The helper keeps sending audio, and "hey Claude" is still heard.

Consumer declaration: none; the helper's socket protocol is unchanged, and `--self-test` is a new flag that exits before the socket opens.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
