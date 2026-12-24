The test of `ticket:serve`'s host-file check, which starts a whole board, is named as an end-to-end test, and its entry is gone from `spawn-limits.baseline.json`. The test itself is unchanged.

```sh
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server-host-file.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts
```
