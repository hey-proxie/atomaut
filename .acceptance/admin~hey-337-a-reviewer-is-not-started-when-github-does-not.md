A sweep of open pull requests goes on while a review claim waits to be read back, and the log says when a claim that could not be made is tried again (HEY-337, step 2 of 2).

- `src/ticket-mode/claim-retry.ts`: a sweep leaves a look whose claim begins to wait, and settles only once every look it left has ended.
- `src/ticket-mode/pool-reviewers.ts`: the sweep of open pull requests, the sweep of green heads and the look a delivery names use it. A refused claim of a head the next sweep starts is logged with `; the next review sweep tries again, within 3 minutes`.
- `plugins/atomic-reviewer/port.ts`: calls `StartHow.claimWaits` (reviewer contract 2.6) once, before the first wait.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test plugins/atomic-reviewer/claim-wait-sweep.test.ts plugins/atomic-reviewer/two-pools.test.ts src/ticket-port/review-claim.test.ts
```
