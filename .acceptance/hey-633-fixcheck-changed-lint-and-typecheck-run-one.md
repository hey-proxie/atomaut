`check:changed` runs its typecheck after its lint instead of beside it, the typed lint and the tests after both, and `budget run` books it no less than 4.5 GiB instead of 5 GiB.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed/check-changed-stages.test.ts src/packaging/check-changed/check-changed-stages.e2e.test.ts src/ticket-mode/jobserver/budget-command-suite.test.ts src/ticket-mode/jobserver/budget-command-killed.test.ts src/ticket-mode/jobserver/suite-memory.test.ts
```
