`ticket` answers several tickets in one call, one line each, and `pr` with `failures: true` says why each red check of a pull request's head failed.

Acceptance:
```bash
set -euo pipefail
node scripts/lint.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/mcp src/ticket-mode/check-failures src/ticket-mode/pull-route
```
