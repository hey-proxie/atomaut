`ticket` answers several tickets in one call, one line each, and `pr` with `failures: true` says why the first eight red checks of a pull request's head failed, from their jobs' logs. It names every further red check with a note that its log was not read, and a cancelled check or an unreadable log the same way.

Acceptance:
```bash
set -euo pipefail
node scripts/lint.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/mcp src/ticket-mode/check-failures src/ticket-mode/pull-route
```
