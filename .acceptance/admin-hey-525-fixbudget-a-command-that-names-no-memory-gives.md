A command that names no `--memory` is booked at what it is known to use, and what it does not use goes back to the budget while it runs (HEY-525).

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-memory.test.ts src/ticket-mode/jobserver/waiting.test.ts src/ticket-mode/jobserver/booking.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/budget-command-hold.test.ts src/ticket-mode/jobserver/budget-command-memory.test.ts src/ticket-mode/jobserver/memory-return.test.ts
```
