The voice listener waits for Whisper and Kokoro for as long as one is down, instead of ending after 60 s (HEY-296, step 2 of 4).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/servers-ready.test.ts plugins/voice/index.test.ts src/messaging/listen.test.ts
```

Mutation: put the 60 s throw back in `waitForServers`, and the HEY-296 tests of `servers-ready.test.ts` and `listen.test.ts` fail.
