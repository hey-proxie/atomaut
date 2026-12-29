A ticket planned again under another file name is read from its current plan: the one the board stamped last, picked by one function (`src/ticket-mode/plan-claims/current-plan.ts`). Superseded files move from `paths/` to `previous-plan/`.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/plan-claims/current-plan.test.ts src/ticket-mode/pool-ticket-text/plan-folder.test.ts src/ticket-mode/pool/plans/planned-again.test.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts
```

Mutation: in `current-plan.ts`, make `currentPlanOf` return the first candidate by name, and the "old name sorting first" test in `planned-again.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
