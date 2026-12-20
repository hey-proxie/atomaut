A verifier run may end an After-merge check on `read-again` (HEY-220): the check stays open, files nothing, and is due again at the run's `readAgainAt` (held to 1 hour to 7 days on); after 3 reads again the board closes it failed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/read-again.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/window.test.ts src/ticket-mode/pool-check-read-again.test.ts
```

Mutation: make `awaitsWindow` ignore a `dueAt` on a check with no delay, and the pool test's "no run before dueAt" assertion fails.

Consumer-declaration: none -- no host file key or contract changes.
