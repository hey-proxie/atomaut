`src/packaging` holds at most 20 files of its own besides its `.types.ts` files: 172 more are in folders named after what they are about. No test title is gone.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/packaging | grep -v / | grep -vc '\.types\.ts$')" -le 20 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/work-gate-source/work-gate-source.test.ts src/packaging/work-gate-source/work-gate-split-overlap.test.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/source-guards/no-search-reads.test.ts src/lib/blank-comments-callers.test.ts
```
