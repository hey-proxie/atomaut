# Read plan files without holding the board's thread (HEY-631, step 1 of 2)

Every board caller of the plan-file functions reads them asynchronously through `pool-ticket-text/plan-files.ts`, except the first pass after a start (`running-watch.ts`), which is step 2. A plan file or folder that cannot be read still rejects with its name.

The slow-disk tests make the read of a plan file (a FIFO) take 3 s and require a 20 ms timer of the same thread never to have a gap of 100 ms.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-ticket-text/plan-files.e2e.test.ts src/ticket-mode/pool-ticket-text/plan-folder.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/plan-claims/current-plan.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts
```
