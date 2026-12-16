Saying "stop listening" (or "go to sleep", "that's all", "goodbye", with polite words around them) puts the voice listener to sleep until "hey Claude", and stops a reply that is playing. A spoken `ack` says so aloud, and "hey Claude" on its own is answered aloud under `ack: "front"` as under `ack: "spoken"`.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/intent.test.ts plugins/voice/listen.test.ts plugins/voice/send.test.ts plugins/voice/index.test.ts
```

Mutation: drop the interrupt in `#sleepOnRequest` and "stop listening over a reply stops the reply and puts it to sleep…" fails; play `sleep` in place of `bye` there and the same test fails, as does "goodbye Claude puts it to sleep…"; make `isSleep` ignore `SLEEP_FILLER`, or drop the `hasSleep` check, and "stop listening, go to sleep and that's all put it to sleep…" fails (polite sleep phrases are not sleep, or "thanks" alone is); in `Speaker.#spokenCue` drop `"front"`, speak `sleep`, or stop speaking `bye`, and "ack front/spoken: hey Claude on its own is answered aloud…" fails.

Consumer-declaration: none. No setting changes; the default `ack` (`"earcon"`) behaves as before apart from the new sleep phrases.
