The echo-cancelling helper no longer turns down every other sound on the Mac while it listens: right after `setVoiceProcessingEnabled(true)`, `keepOtherAudioLoud` sets macOS's voice-processing ducking to no advanced ducking and the minimum level (macOS 14 and later; on 12–13 there is no setting and nothing changes).

The acceptance criteria, and the test that proves each:

- The helper calls `keepOtherAudioLoud(input)` on the line after voice processing is enabled, and that sets `voiceProcessingOtherAudioDuckingConfiguration` to `enableAdvancedDucking: false, duckingLevel: .min`: `voice processing does not turn down the Mac's other audio ...` (`plugins/voice/helper.test.ts`), which reads the Swift source as the helper's other source checks do.
- The Swift compiles: the `voice-helper` workflow compiles and signs it on macOS for this pull request, and `swiftc` is run below where it exists.

Not checked here, and why: that macOS keeps the setting and other audio stays loud. Nothing can check that off the person's Mac: turning voice processing on touches the microphone, and a process with no microphone grant is killed (a `--check-ducking` self-test built from this source and run outside the signed, granted app exits 139), so neither CI's macOS runner nor the Linux reviewer can run it.

After-merge check, by the person who uses voice (the repo owner), on their MacBook with `capture: "helper"`: run `sh plugins/voice/helper/build.sh`, allow VoiceHelper the microphone if asked, then `agent-org stop listener; agent-org start listener`. Play music or a video at a fixed system volume before and after the listener starts: it is at the same loudness with the listener running. Done once already, on a MacBook Pro (macOS 27.2) with the helper built from this branch: other audio stayed at normal volume, where before this change it went quiet.

Mutation: removing the `keepOtherAudioLoud(input)` call, or changing `.min` or `false`, turns the new test red.

Consumer declaration: none; no interface changes.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
