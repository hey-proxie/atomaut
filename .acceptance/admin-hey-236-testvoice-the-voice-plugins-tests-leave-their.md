# HEY-236: voice tests remove their short directories

The voice tests' `shortDirectory` and `helperWorld` directories are removed, and started fake helpers quit, by a top-level `afterEach` in `plugins/voice/fake-helper.ts`. `plugins/voice/fake-helper.test.ts` fails if one is left.

Acceptance:
```bash
pnpm exec rstest run -c scripts/rstest/rstest.config.ts plugins/voice/helper-send.test.ts plugins/voice/checks.test.ts plugins/voice/helper-client.test.ts plugins/voice/fake-helper.test.ts
```
