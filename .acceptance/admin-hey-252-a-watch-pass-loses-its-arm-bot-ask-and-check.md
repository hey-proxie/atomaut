# HEY-252: keep a watch pass's records when the run is handed a round during prepareStandoff

A watch pass that asked the arm bot, or reran a red check, and whose run is handed a round while the stand-off is prepared now keeps those records, so the next watch does not repeat them at the same head.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-watch-prepare-record.test.ts src/ticket-mode/pool-watch-moved-record.test.ts src/ticket-mode/pool-standoff-queue-record.test.ts src/ticket-mode/pool-watch-stale-run.test.ts
```
