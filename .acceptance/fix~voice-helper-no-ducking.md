The echo-cancelling helper no longer turns down every other sound on the Mac while it listens: right after `setVoiceProcessingEnabled(true)`, `keepOtherAudioLoud` sets macOS's voice-processing ducking to no advanced ducking and the minimum level (macOS 14 and later; on 12–13 there is no setting and nothing changes).

The acceptance criteria, and the test that proves each:

- The helper calls `keepOtherAudioLoud(input)` on the line after voice processing is enabled, and that sets `voiceProcessingOtherAudioDuckingConfiguration` to `enableAdvancedDucking: false, duckingLevel: .min`: `voice processing does not turn down the Mac's other audio ...` (`plugins/voice/helper.test.ts`), which reads the Swift source as the helper's other source checks do.
- The Swift compiles: the `voice-helper` workflow builds, signs and checks the app on macOS for this pull request, and `swiftc -parse` is run below where `swiftc` exists.
- The `voice-helper` workflow is one GitHub accepts, so that the build above happens: `the workflow is one GitHub accepts ...` (`plugins/voice/helper.test.ts`). The workflow set `${{ runner.temp }}` in the job's `env:`, where the `runner` context does not exist, so GitHub refused the file and every run had no jobs (run 49829224072). A first step now writes the folder to `$GITHUB_ENV`. Mutation: putting the job's `env:` back turns the test red.

No runtime test of the ducking exists. This is decided on the ticket: [HEY-144](https://linear.app/heyproxie/issue/HEY-144/fixvoice-the-helper-no-longer-ducks-other-audio-on-the-mac-holds-2398), "Decisions (Owner (Claude, delegated by the chairman), 2026-12-16)":

> Review finding 'the regression test only regex-matches Swift source' (three rounds on #2398): decided. The runtime ducking of other audio can only be observed in a live macOS audio session with sound playing, which CI cannot give; the after-merge check (the owner plays audio before and after a listener run) is that runtime proof. Merge evidence is: the source-level test (which fails when .min becomes .max, shown by the reviewer's own mutation), swiftc -parse, and the macOS build workflow. The worker records this Decision in the PR's Acceptance as the reason no runtime test exists, so the reviewer judges the change against it.

What a run off the person's Mac meets: turning voice processing on touches the microphone, and a process with no microphone grant is killed (a `--check-ducking` self-test built from this source and run outside the signed, granted app exits 139).

Also unchecked: other apps' sound now reaches the microphone louder than when it was ducked, and the echo canceller removes only what the helper itself plays (`plugins/voice/README.md`). Whether music or a video is now heard as speech, or cuts a reply short, has not been tried. `"voiceprint": "on"` is the existing setting that ignores sound that is not the owner's voice.

After-merge check, by the person who uses voice (the repo owner), on their MacBook with `capture: "helper"`: run `sh plugins/voice/helper/build.sh`, allow VoiceHelper the microphone if asked, then `agent-org stop listener; agent-org start listener`. Play music or a video at a fixed system volume before and after the listener starts: it is at the same loudness with the listener running. Done once already, on a MacBook Pro (macOS 27.2) with the helper built from this branch: other audio stayed at normal volume, where before this change it went quiet.

Mutation: removing the `keepOtherAudioLoud(input)` call, or changing `.min` or `false`, turns the ducking test red.

Consumer declaration: none; no interface changes.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/helper.test.ts
if command -v swiftc >/dev/null 2>&1; then swiftc -parse plugins/voice/helper/VoiceHelper.swift; fi
```
