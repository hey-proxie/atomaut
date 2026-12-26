The live runs hold together the cores they use, not one each, and a `budget run` whose command has at least 3 measured peaks is booked at the worst of them with 20% over while its memory cap still follows what it named (HEY-446, ADR 0034 and 0035). `idle-runs-replay.test.ts` holds the ticket's figures and the four guard cases, `booking.test.ts` the changed limits.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/host-pressure/scope-use.test.ts src/ticket-mode/board-routes/host-route.test.ts src/mcp/logs/host-lines.test.ts src/mcp/host-tools/budget-tool.test.ts
```
