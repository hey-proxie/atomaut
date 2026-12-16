With `messaging.voiceprint: "on"`, the voice listener hears only the voice enrolled with `agent-org voice:enrol`: another voice cannot wake it, reach the liaison, stop a reply or cut one. The voiceprint is compared on the machine (sherpa-onnx, optional dependency); off by default.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/voiceprint.test.ts plugins/voice/enrol.test.ts plugins/voice/listen-voiceprint.test.ts plugins/voice/listen.test.ts plugins/voice/settings.test.ts plugins/voice/index.test.ts src/packaging/bin-commands.test.ts
```

Mutation: drop `!this.#isEnrolled(segment)` from `#mayTranscribe` and "asleep, another voice saying hey Claude does not wake it…" and "awake, another voice is neither forwarded…" fail; drop it from `#handleOverPlayback` and "over a reply, another voice saying stop…" fails; use `BARGE_IN_MS` in place of `#bargeInMs()`, or skip the `#isEnrolled` check before `#bargeIn()`, and "over a reply, the enrolled voice cuts it once it has talked long enough…" or "another voice … talking for a second neither stops nor cuts it" fails; make `voiceprintOf` keep every clip and "the voiceprint leaves out an enrolment clip…" and "the voiceprint is made of the person's sentences…" fail; make `VoiceMatch.matches` log what was said or not log and "the match hears the enrolled voice, and logs…" fails; drop the model check in `readVoiceprint` and "a voiceprint is written and read back…" fails; in `create`, skip `voiceMatchOf` and "voiceprint on with no voiceprint enrolled is refused…" fails.

Consumer-declaration: `messaging.voiceprint` ("off" or "on", default "off") and `messaging.voiceprintThreshold` (0 to 1, default 0.35) are new keys in the voice manifest (`plugins/voice/package.json`, `settings.ts`); a new command `voice:enrol` (`src/commands.ts`); a new optional dependency `sherpa-onnx-node` 2.0.4 (`package.json`, `pnpm-lock.yaml`). No host changes unless it sets voiceprint on.
