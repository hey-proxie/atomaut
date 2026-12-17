The voice helper reopens its audio engine when macOS stopped it, instead of keeping its streams open with no audio.

What happened (2026-12-16 and 2026-12-17, the owner's MacBook, `capture: "helper"`): twice the helper stayed connected at 0% CPU, sending no frames, until it was killed by hand. AVAudioEngine stops when the audio hardware changes. The helper's `isCapturing` then stays set over a stopped engine: `add` sees it set and never starts the engine for a new client, and nothing restarts it for the clients it has. The listener's own half (asking again after 3 s with no frames) is its own pull request, `fix/voice-helper-stall`.

The acceptance criteria, and the test that proves each:

- `add` stops and reopens the capture when `isCapturing` is set but the engine is not running. An `AVAudioEngineConfigurationChange` observer reopens it, off the posting thread, while anybody records: `a capture that finds the engine stopped under it opens the microphone again ...` (`plugins/voice/helper.test.ts`). This reads the Swift source, as the helper's other checks do.
- The Swift compiles: the `voice-helper` workflow builds it on macOS for this pull request, and `swiftc -parse` runs below where `swiftc` exists.

No runtime test of the engine exists, for the reason already decided on [HEY-144](https://linear.app/heyproxie/issue/HEY-144/fixvoice-the-helper-no-longer-ducks-other-audio-on-the-mac-holds-2398) for this helper. Running the engine needs a live macOS audio session with the microphone grant, which CI cannot give. A process without the grant is killed (exit 139). The merge evidence is the source test, `swiftc -parse` and the macOS build. Runtime evidence is the owner's Mac: built and installed from this source on a MacBook Pro (macOS 27.2), the helper came up at ~16% CPU, the listener reported `hearing`, and the microphone grant carried over.

After-merge check, by the repo owner on their MacBook with `capture: "helper"`: with the listener hearing, plug in or unplug headphones (an audio hardware change). The helper keeps sending audio: `ps -o %cpu -p $(pgrep -f VoiceHelper.app/Contents/MacOS/VoiceHelper)` stays above zero, and "hey Claude" is still heard.

Mutation: removing the `if isCapturing && !engine.isRunning { stopCapture() }` line, the observer, or the `guard` in `reopenAfterChange` turns the source test red.

Consumer declaration: none; the helper's protocol is unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
