# The first pass after a start reads plan files without holding the board's thread (HEY-631, step 2 of 2)

The first pass after a board start reads each recorded run's plan through `plan-files.ts`. No board module imports the synchronous reads any more. A plan that cannot be read is logged and leaves the run's steps as they were.

The slow-disk tests make the read of a plan file (a FIFO) take 3 s and require a 20 ms timer of the same thread never to have a gap of 100 ms.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-watch/recorded-steps-wait.e2e.test.ts src/ticket-mode/pool-ticket-text/plan-files.e2e.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/plans/planned-again.test.ts src/ticket-mode/plan-claims/current-plan.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts plugins/linear/tickets/uploads.test.ts
```
