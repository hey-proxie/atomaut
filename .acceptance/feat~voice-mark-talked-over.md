Voice tells the liaison when a message cut its spoken reply: an utterance that cut a reply still playing is forwarded with `TALKED_OVER` before it; one said over a reply that had already ended is forwarded as it was said.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/listen.test.ts
```

Mutation: forward without `TALKED_OVER` and "awake, what was said over the reply is then heard as any utterance is, and forwarded once, after the cut" fails; mark every barge-in and "a reply that ended while the person went on talking is not cut again" fails.

Consumer-declaration: none -- no setting or host file key changes.
