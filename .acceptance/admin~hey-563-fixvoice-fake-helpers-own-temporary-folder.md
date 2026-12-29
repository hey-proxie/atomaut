# HEY-563: the voice fake helper notices a test folder its removal left behind

`removeDirectories` in `plugins/voice/fakes/fake-helper.ts` now lists each folder once after removing it. A folder that is still there, or that cannot be listed, is reported with its path and stays registered, and the other folders are still removed.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/fakes/fake-helper.test.ts plugins/voice/checks.test.ts plugins/voice/helper-link/helper-client.test.ts plugins/voice/helper-link/helper-send.test.ts src/plugins/boundary.test.ts
```
