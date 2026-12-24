A reviewer the board starts with a private `TMPDIR` also has `A11Y_PRIVATE_TMP_BASE` set to that directory, on the async start the board uses and on the sync one. A reviewer started without one has neither. The sandbox is as it was.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/session-tmp.test.ts src/ticket-mode/reviewer-gate
```
