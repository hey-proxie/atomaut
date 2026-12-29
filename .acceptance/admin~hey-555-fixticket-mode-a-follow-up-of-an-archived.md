A write that Linear refuses because its ticket is archived no longer fails the request. A follow-up of an archived ticket is filed, has its plan and names the archived ticket with a link; any other refusal still fails the request as before (HEY-555, step 1 of 2).

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx eslint plugins/linear src/ticket-mode/run-filing src/ticket-mode/missing-tickets
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts plugins/linear/tracker-writes.test.ts src/ticket-mode/run-filing/archived.test.ts src/ticket-mode/missing-tickets src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/pool-settle/pool-settle-no-complete.test.ts src/ticket-mode/board-routes/tracker-write-route.test.ts src/ticket-mode/decisions/decision-route.test.ts src/mcp/tickets/tracker-tools.test.ts
```
