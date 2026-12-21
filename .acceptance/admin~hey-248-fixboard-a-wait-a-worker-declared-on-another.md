A queued run the board stopped for a wait its worker declared on another ticket (`stoppedForBlocker`) no longer stays held after a person removes the relation or adds a decision (HEY-248, step 1 of 3). `releaseWait` (`queue/queue-blocker-wait.ts`) moves the key into `stoppedForBlocker.released` and keeps the record, so the run resumes its own session and is not re-planned; the unlink route tells the board (`unlinked`), the tracker's own reads release a key they listed and then no longer list, and `followTicketTexts` releases every waited key when the ticket gains a decision the worker was not briefed with.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-blocker-wait.test.ts src/ticket-mode/tracker-write-route.test.ts src/ticket-mode/pool-ticket-wait.test.ts
```

Mutation: make `releaseOnDecision` in `src/ticket-mode/pool-ticket-text.ts` return at once, and the decision test of `pool-ticket-wait.test.ts` fails; drop the `noteListedStops` call in `recordBlockers`, and its tracker-unlink test fails.

Consumer-declaration: none -- no host file key or contract changes.

## Step 2 of 3: a worker can wait on a fleet lease or a free fleet

`waitingOn` takes `{ "fleetLease": "<holder or label>" }` and `{ "fleet": "free" }` (`wait-on/wait-parse.ts`). The board reads `lease list --json` through `tickets.fleetCommand` (`fleetLeasesVia`, `wait-on/wait-read.ts`), keeps the run in its pane like a fleet job, wakes it once when no lease matches (or no `capture`/`maintain` lease is held), and never ends a wait on a listing it cannot read.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-lease.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-read.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/outcome.test.ts
```

Mutation: make `holdsWait` in `wait-on/wait-read.ts` return false for a lease wait, and the lease-ends test of `pool-wait-lease.test.ts` fails at its "held" step; make `leasesOf` return `[]` for an unparsable listing, and the unreadable-listing test fails.
