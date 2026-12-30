`in-copies.ts` of break-check is split by responsibility and keeps its path. The code is moved, not rewritten. `settledBefore` moves, so `command.ts` imports it from its new module. No test moved: each runs the command as a whole. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/break-check/break-check-command.e2e.test.ts src/break-check/break-check-own-faults.e2e.test.ts src/break-check/break-check-report.e2e.test.ts src/break-check/break-check.e2e.test.ts
```
