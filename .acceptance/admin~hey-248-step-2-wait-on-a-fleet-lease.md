A worker can wait on a fleet lease or a free fleet (HEY-248, step 2 of 3). `waitingOn` takes `{ "fleetLease": "<holder or label>" }` and `{ "fleet": "free" }` (`wait-on/wait-parse.ts`). The board reads `lease list --json` through `tickets.fleetCommand` (`fleetLeasesVia`, `wait-on/wait-read.ts`), keeps the run in its pane like a fleet job, wakes it once when no lease matches (or no `capture`/`maintain` lease is held), and never ends a wait on a listing it cannot read.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-lease.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-read.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/outcome.test.ts
```

Mutation: make `holdsWait` in `wait-on/wait-read.ts` return false for a lease wait, and the lease-ends test of `pool-wait-lease.test.ts` fails; make `leasesOf` return `[]` for an unparsable listing, and the unreadable-listing test fails.

Consumer-declaration: none -- no host file key or contract changes.
