A head the board's own review hold keeps from green is reviewed by the sweeps and by `review`, and a `deliberateRefusals` that failed or was cancelled under the hold is rerun after the approval (HEY-391).

Acceptance:
```bash
set -euo pipefail
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool-reviewers/held-review-checks.test.ts src/ticket-mode/pool-reviewers/pool-approval-coverage.test.ts src/ticket-mode/merge-holds/review.test.ts plugins/github/reviews/reviews.test.ts plugins/atomic-reviewer/port.test.ts
```
