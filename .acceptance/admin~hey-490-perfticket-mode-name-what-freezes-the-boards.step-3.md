# HEY-490 step 3 of 3: the trial, and the waits on the drive off the board's thread

The state files the live lines name are written by one shared writer off the board's thread, programs start on a thread of their own, the database is checkpointed on another, and the temp clean-up, the findings scan, the stack base read and the ticket processes' reads are asynchronous. `docs/board-thread-holds.md` has the trial's table. A board that is stopped or restarted writes all that waits first.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/state-files/kept-writes.test.ts src/ticket-mode/server/pending-saves.e2e.test.ts src/ticket-mode/host-pressure/relief.test.ts src/plugins/program-thread.test.ts src/ticket-mode/run-environment/run-isolation.test.ts src/ticket-mode/run-environment/legacy-temporary.test.ts src/ticket-mode/run-environment/bounded-removal.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts src/ticket-mode/queue-store
```
