The board adds each settled CI run it reads to a daily ledger (`ci-days.json`), shows the last two complete ISO weeks on the pool bar, and closes an `Observe: ci-total` After-merge check by comparing the first two whole weeks after the install.

What proves it: `src/ticket-mode/ci-spend/ledger.test.ts` (sums by weight, a run counts once), `ledger-sweep.test.ts` (days outlive the cut of departed tickets, and `serve` schedules the sweep), `ci-weeks-route.test.ts` (both weeks answered), `src/ticket-mode/after-merge/observe-ci-total.test.ts` (pass, fail, still running, empty ledger, install, plan check), `ui/src/runs/ci-weeks.test.tsx` (the pool bar note; run by `pnpm ui:test`).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-spend/ledger.test.ts src/ticket-mode/ci-spend/ledger-sweep.test.ts src/ticket-mode/ci-spend/ci-weeks-route.test.ts src/ticket-mode/after-merge/observe-ci-total.test.ts src/ticket-mode/after-merge/plan-section.test.ts src/ticket-mode/loop-load-routes.test.ts
```

Consumer-declaration: none -- a file in the board's own state, one read route and one Observe spec; no plugin contract changes.
