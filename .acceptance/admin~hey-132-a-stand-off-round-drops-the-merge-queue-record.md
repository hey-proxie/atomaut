# A watch that starts a stand-off round keeps the merge queue and check records (HEY-132)

When a watch starts a run's re-review stand-off round, it first records what the same pass did about the run's other pull requests: an ask of the arm bot, and a rerun of a red check. Before, both records were lost, so the arm bot was asked again and the check rerun again at the same head.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-standoff-queue-record.test.ts src/ticket-mode/pool-standoff-route.test.ts src/ticket-mode/pool-standoff-record.test.ts src/ticket-mode/pool-standoff-worker.test.ts src/ticket-mode/pool-standoff-planner.test.ts src/ticket-mode/pool-standoff-deciding.test.ts src/ticket-mode/pool-merge-queue.test.ts src/ticket-mode/pool-merge-queue-unarmed.test.ts src/ticket-mode/pool-merge-queue-named-again.test.ts
```
