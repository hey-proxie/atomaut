The work gate and its command are gone, and what shared its files still works: the reviewer's reading of checks, the wake orders, the release of a claim, the unpark pass, the ledger reports and the trace's clock.

Acceptance:

```bash
set -euo pipefail
test ! -e src/work-gate.ts
test ! -e src/work-gate-program.ts
! grep -q '"work:gate"' src/commands.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/ticket-mode/reviewer-gate/verdict-orders.test.ts src/work-gate/scope-added-orders.test.ts src/trunk/blast-tail.test.ts \
  src/packaging/wake-orders/wake-order-shape.test.ts src/packaging/wake-orders/wake-keyed-first-review.test.ts \
  src/packaging/work-gate-offers/work-gate-merged-release-cross-repository.test.ts src/unpark-satisfied/owned-worktree.test.ts \
  src/packaging/row-state/row-mode-cycle.test.ts src/packaging/waiting-rows/wait-release-states.test.ts src/ticket-port/ticket-port.test.ts
```
