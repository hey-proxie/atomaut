A ticket set Done or Canceled is never started: a queued run for it is dropped with a board-log line. The idle-blocker sweep leaves a ticket whose run a person dismissed to a person, so a Decision added to a finished ticket that is then dismissed queues nothing.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-settled-drop.test.ts src/ticket-mode/pool-idle-blockers.test.ts src/ticket-mode/pool-decisions-change.test.ts src/ticket-mode/partial-merge-reopen.test.ts
```
