The CI-spend hold is for new CI only and holds one ticket at most once in 30 minutes; a run that works only in public repositories is warned and never held (`tickets.ciHoldPublic: true` holds it); `tickets.ciBudgetMinutes` and that key are read from the host file on every sweep.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-spend/watch-holds.test.ts src/ticket-mode/ci-spend/watch.test.ts src/ticket-mode/ci-spend/budget.test.ts src/ticket-mode/ci-spend/view.test.ts src/ticket-mode/ci-spend/store.test.ts src/ticket-mode/ci-spend/live-settings.test.ts src/ticket-mode/settings.test.ts src/ticket-mode/server.test.ts
```

Mutation: drop the `backfill` line from `holdDue` and "a backfill crossing several multiples holds nothing" fails; filter `startedBy` on the run's creation time and "a re-run's jobs are new CI" fails; make `onlyPublic` return false and "a public repository warns only" fails; give `liveCiSettings` the start-time settings and "a changed budget takes effect on the next sweep" fails.

Consumer-declaration: none -- one new optional host-file key, `tickets.ciHoldPublic` (default false), which no other repository sets or reads.
