Voice quick end of turn: after `quickEndMs` (600 ms by default) of silence the listener transcribes what was said so far and ends the utterance at once when it reads as a finished sentence (`soundsFinished`), keeping the transcript so it is not transcribed twice; a sentence that trails off waits for `endSilenceMs`; `quickEndMs: 0` turns it off.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/listen.test.ts plugins/voice/intent.test.ts plugins/voice/settings.test.ts
grep -q '"quickEndMs"' plugins/voice/package.json
```

Mutation: make `soundsFinished` return false always and the quick-end test fails; drop the kept transcript in `#transcriptOf` and the "transcribed only once" assertion fails.

Consumer-declaration: `messaging.quickEndMs` is a new optional plugin setting, absent means 600.
