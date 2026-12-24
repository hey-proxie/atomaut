274 tests that were on main before #2717 and not after it are back, in the 27 files they were moved to.

Acceptance:
```bash
set -euo pipefail
node scripts/lint.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/wake src/ticket-mode/server src/ticket-mode/settings src/messaging/converse src/deliberate-refusal-verdict.test.ts
```
