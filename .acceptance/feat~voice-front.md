`plugins/voice/front.ts` keeps one `claude` process (Haiku, no tools, no MCP, no settings, no session on disk) warm beside the listener. With `ack: "front"`, the listener asks it about each forwarded utterance, says its sentence at once, and gives the message to the liaison only when it answers `PASS:`; a slow, gone or unreadable front says nothing and the message goes on. Each reply the speaker says is told to the front.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/front.test.ts plugins/voice/listen.test.ts plugins/voice/send.test.ts plugins/voice/settings.test.ts plugins/voice/index.test.ts
```

Mutation: make `#frontThenForward` always call `onForward` and "with a voice front, its sentence is said first…" fails (small talk reaches the liaison); drop the `#frontSpoke` check in `Speaker.#acknowledge` and "ack front: …" fails (the phrase is said after the front's sentence); set `#frontSpoke` on a sentence that answered alone (`SELF`) and the same test fails (the next message the front gave nothing for goes unacknowledged); drop `told` from `Speaker.send` and the same test fails; make `answerOf` ignore the mark and "an answer is read by its mark…" fails. In `index.ts`: drop `front?.warm()`, the `front?.close()` in `listenThenCloseFront`, or the speaker's `told`, and "ack front, through the provider: …" fails; `frontOf` finding no `claude` on the `PATH` is "ack front: the front is the claude on the PATH…".

Consumer-declaration: `messaging.ack` gains the value `"front"` (manifest `plugins/voice/package.json` and `settings.ts`); the default stays `"earcon"`, so no host changes unless it sets it.
