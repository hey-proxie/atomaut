Step 1 of 3 of HEY-610. An interrupted or cut-off `budget run` ends everything its command started and gives its lease back, a budget run a signal ended before its grant is never turned into an unleased run, a whole lint the budget gives no lease does not run, and `lint` books 3 GB.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/budget-command-interrupted.e2e.test.ts src/ticket-mode/jobserver/output-loss.test.ts src/ticket-mode/jobserver/interrupted-command.e2e.test.ts src/ticket-mode/jobserver/budget-command-stop.test.ts src/suite-slots/leased-start.test.ts src/packaging/whole-lint/whole-lint.test.ts
```
