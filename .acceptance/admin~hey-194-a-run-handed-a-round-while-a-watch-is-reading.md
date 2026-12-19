# A watch pass keeps its arm bot asks and check reruns when the run is handed a round mid-pass (HEY-194)

When a person presses Respond while a watch pass is still reading a finished run, the pass has already asked the arm bot or rerun a red check. Before, the record of those acts was dropped with the run, so the next watch asked or reran again at the same head. Now the pass writes what it did into the round the run was handed.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-watch-moved-record.test.ts src/ticket-mode/pool-standoff-queue-record.test.ts src/ticket-mode/pool-watch-stale-run.test.ts src/ticket-mode/queue.test.ts
```
