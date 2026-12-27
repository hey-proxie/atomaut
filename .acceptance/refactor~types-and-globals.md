The code outside tests sets no global, the types of `import-cycles.ts` have their own file, and the old tick's spawn timing is gone.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/source-reading/import-cycles.test.ts src/packaging/row-state/row-mode-cycle.test.ts src/test-host/test-spawn-limit.test.ts src/ticket-mode/loop-load/loop-load-fetch.e2e.test.ts src/lib/walk-scope.e2e.test.ts
! git grep -n 'ts-types-in-types-file' -- src plugins scripts
! git grep -nE 'ATOMAUT_TICK_CENSUS|ATOMAUT_GATE_SPANS' -- src plugins scripts host
```
