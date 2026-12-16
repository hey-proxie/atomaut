A spoken stop with filler words around it stops, more ways of saying stop are stop phrases, "stop listening" interrupts the liaison as well as the speech, and `voice:enrol --helper` records through the voice helper.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/enrol.test.ts plugins/voice/intent.test.ts plugins/voice/listen.test.ts plugins/voice/settings.test.ts
```

Mutation: match stops with `isWhole` again and "a stop said with filler words around it is still a stop…" fails; put "the" or "build" in `STOP_FILLER` and the same test's messages, and "a transcript that repeats a stop phrase…", fail; drop `await this.#stop()` from `#sleepOnRequest` and "goodbye Claude puts it to sleep…" and "stop listening over a reply…" fail; make `enrolSourceOf` ignore `--helper`, or `recordingOf` record the device for a helper source, and "--helper enrols from the voice helper…" fails; drop the abort from `framesFor` and "the helper's frames are kept until there are enough…" fails; leave the manifest's `stopPhrases` default behind `DEFAULTS` and "the manifest's defaults are the plugin's" fails.

Consumer-declaration: the voice manifest's `messaging.stopPhrases` default gains seven phrases (`plugins/voice/package.json`, `settings.ts`); `voice:enrol` gains the `--helper` switch. A host that set its own `stopPhrases` keeps them.
