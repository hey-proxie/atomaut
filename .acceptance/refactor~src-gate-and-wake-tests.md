The loose `work-gate-*` and `wake-*` tests of `src/` are in folders of `src/packaging` named after what they are about. No test title is gone.

Acceptance:
```bash
set -euo pipefail
[ "$(ls src | grep -cE '^(work-gate|wake)-.*\.test\.ts$')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/blank-comments.test.ts src/packaging/work-gate-offers/work-gate-engineer-order-paths.test.ts src/packaging/acceptance-commands/declared-history-and-remedies.test.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/wake-reviewer/wake-reviewer-instance.test.ts
```
