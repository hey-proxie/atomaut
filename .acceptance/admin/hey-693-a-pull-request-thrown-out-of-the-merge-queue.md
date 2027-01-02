A pull request held after three removals from the merge queue names the failed tests, and `release_pr` with a reason ends that hold (HEY-693, step 1 of 3). The tests replay a11ign/announcement-emulator#534 with its real log lines.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-mends src/ticket-mode/check-failures/job-failure.test.ts src/ticket-mode/pull-routes/pull-hold-route.test.ts src/mcp/pull-requests/hold-tools.test.ts src/ticket-mode/board-view/pull-requests/not-merging.test.ts src/ticket-mode/held-pulls src/ticket-mode/pool-merge-queue/pool-merge-queue.test.ts
```
