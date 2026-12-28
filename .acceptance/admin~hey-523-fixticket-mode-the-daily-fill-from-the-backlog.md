A ticket the board queued itself (the idle fill, the operator run, or a finding) now starts new work only while no ticket a person queued waits, runs, holds or awaits cores of the budget, or holds a lease of the fleet, and one filled ticket at a time. Its card says what it gives way to. A finding marked `single` (no rule, seen on one page or in one reading) is held for a person instead of filed.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/filled-tickets src/ticket-mode/host-pressure/pool-fit.test.ts src/ticket-mode/board-filing/single-finding.test.ts src/ticket-mode/board-filing/route.test.ts src/ticket-mode/board-filing/held.test.ts src/mcp/check-in/check-in-tool.test.ts src/mcp/attention/findings-backlog.test.ts src/ticket-mode/brief-text/brief-scope.test.ts
```
