The run log records the phase changes it left out: a parked or crashed run that works again, a queued talk session that is removed or cannot start, and the seat of a broken wait cycle. The run's page words the new events, and the idle count reads them.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-log.test.ts src/ticket-mode/queue/queue-cycle.test.ts src/ticket-mode/idle-queue/minutes.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts run-detail-timeline
```
