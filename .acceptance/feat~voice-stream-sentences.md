Voice speaks a reply's first sentence first: `pcmOf` asks Kokoro for the first sentence on its own (`firstSentenceOf`), then for the rest, and plays both as one stream after a single lead-in, through ffplay and the helper; a reply of one sentence, or with a short tail, is one request.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/send.test.ts plugins/voice/index.test.ts
```

Mutation: make `firstSentenceOf` return the whole text and "a reply of several sentences is asked for as its first sentence and then the rest" fails; drop the second part in `concatenated` and its byte count fails.

Consumer-declaration: none -- no setting or host file key changes.
