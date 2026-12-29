`atomaut ticket:journal` searches one host's lines in the monitoring store, at every level, and exits 3 when the store cannot show the whole window. On a board with a log store, an After-merge check parked on `<host>-journal` is given to a verifier run, and the verifier's brief names the command.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/logs/journal.test.ts src/ticket-mode/pool/checks/pool-check-journal.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/board-route-hooks/hook-board-log-routes.test.ts
```
