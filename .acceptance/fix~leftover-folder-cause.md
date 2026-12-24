The excerpt of a red check's log starts with the test files that left something in their temporary directory, when no test failed; with failing tests they come after those.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/check-failures
```
