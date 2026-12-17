The voice helper reopens its audio engine when macOS stopped it, instead of keeping its streams open with no audio.

What happened (2026-12-16 and 2026-12-17, the owner's MacBook, `capture: "helper"`): twice the helper stayed connected at 0% CPU, sending no frames, until it was killed by hand. AVAudioEngine stops when the audio hardware changes. The helper's capture flag then stayed set over a stopped engine: a new client saw it set and never started the engine, and nothing restarted it for the clients already there. The listener's own half (asking again after 3 s with no frames) is #2419, merged.

The capture's clients, the AVAudioEngineConfigurationChange observer and the open-and-close decisions now live in `CaptureHub` and `CaptureLifecycle`, apart from AVAudioEngine. `Audio` builds one hub on its engine and forwards `add` and `remove` to it. The helper's `--self-test` runs that same hub with a stand-in engine, real clients and the real NotificationCenter, with no microphone. So the wiring is tested at runtime, as well as the decisions.

The acceptance criteria, and the test that proves each:

- A client that finds the engine stopped under the capture closes it and opens it again. A second client with the engine running opens nothing more. An audio change that stopped the engine under clients opens it again, but not with the engine running, with no clients left, or with nothing capturing. The last client leaving closes the capture, and a capture that cannot open throws and is not taken as capturing. All of these are checked by `VoiceHelper --self-test`, which runs:
  - in the `voice-helper` workflow, on the app it built on macOS (`The capture lifecycle holds ...` step), and
  - in `the capture, run by the helper's own --self-test ...` (`plugins/voice/helper.test.ts`), which compiles the helper and runs it wherever macOS and `swiftc` are. It ran and passed on the owner's MacBook Pro (macOS 27.2).
- Through the hub, as the helper runs it: two clients open the capture once, and one leaving keeps it open. A client that finds the engine stopped opens it again. A configuration change posted by the engine is handled off the posting thread and reopens a stopped capture, while one posted by another object is not taken. The last client leaving closes the capture, and a client whose capture cannot open is not kept (`hubSelfTest` in `--self-test`).
- The workflow runs the self-test: `the workflow runs the helper's self-test on the app it built` (`plugins/voice/helper.test.ts`).

Mutation, each run against the compiled helper's `--self-test` (exit code = failures):

- `add` skipping the stopped-engine check: exit 3.
- `remove` never closing: exit 2.
- The observer taking any object's change: exit 1.
- The observer doing nothing: exit 2.
- `clientArrived` without its stopped-engine reopen: exit 8.

The unchanged source exits 0.

After-merge check, by the repo owner on their MacBook with `capture: "helper"`: with the listener hearing, plug in or unplug headphones (an audio hardware change). The helper keeps sending audio, and "hey Claude" is still heard.

Consumer declaration: none; the helper's socket protocol is unchanged, and `--self-test` is a new flag that exits before the socket opens.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
