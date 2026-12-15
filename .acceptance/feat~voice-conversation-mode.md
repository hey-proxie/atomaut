Voice conversation mode: asleep, an utterance of up to 20 s is transcribed and wakes the listener when it holds the wake phrase anywhere, forwarding only what follows it; `endSilenceMs` ends an utterance asleep as awake; with `ack: "spoken"`, "hey Claude" on its own is answered with a spoken phrase instead of the Pop.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/listen.test.ts plugins/voice/intent.test.ts plugins/voice/send.test.ts plugins/voice/index.test.ts src/messaging/listen.test.ts
grep -q 'up to 20 s are transcribed' plugins/voice/README.md
```

Mutation: restore `>=` in `isPastAsleepCap` and the boundary test fails; make `Speaker.earcon("wake")` ignore `ack` and the spoken-wake test fails; restore the 2.5 s README line and the grep fails.

Consumer-declaration: none -- no host file key changes.
