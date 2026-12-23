A sweep of open pull requests goes on while a review claim waits to be read back, and the log says when a claim that could not be made is tried again (HEY-337, step 2 of 2).

- `src/ticket-mode/claim-retry.ts`: a sweep leaves a look whose claim begins to wait, and settles only once every look it left has ended.
- `src/ticket-mode/pool-reviewers.ts`: the sweep of open pull requests, the sweep of green heads and the look a delivery names use it. A claim that cannot be made, other than of a fresh reviewer for an ended one, is logged with `; the next review sweep tries again, within 3 minutes`.
- While a claim waits, the reviewer keeps its room on the host, the run's re-review rounds are answered one pull request at a time, and a re-review owed or asked by hand whose claim cannot be made is kept for the next sweep.
- `plugins/atomic-reviewer/port.ts`: calls `StartHow.claimWaits` (reviewer contract 2.6) once, before the first wait.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test plugins/atomic-reviewer/claim-wait-sweep.test.ts plugins/atomic-reviewer/two-pools.test.ts src/ticket-port/review-claim.test.ts
```
