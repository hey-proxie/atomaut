A `blocks` or `related` link the board records starts no round and no hold, a person's decision still does, and a merged pull request is never held.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/decisions-change.test.ts src/ticket-mode/tracker-write-route.test.ts src/ticket-mode/pool-decisions-change.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/ticket-mode/pool-decision-keeps-plan.test.ts src/ticket-mode/pool-decision-rereview.test.ts src/ticket-mode/change-hints/feedback.test.ts src/mcp/tracker-tools.test.ts
```
