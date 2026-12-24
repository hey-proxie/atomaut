Five faults that nothing reported:

- the ticket hook reads the program behind a wrapper's flag (`sudo -n rm`, `xargs -r cp`), and refuses a write to the board's database by its path (`hook-wrapper-flags`, `hook-board-database`);
- a failed service that a timer runs is listed on the board, with advice that never says to start it (`failed-timer-service`);
- a decision added while a run is at work or in a talk session is held, and is listed if its pull request merges first; so is one whose run is dismissed with a pull request open (`held-decision-session`, `held-decision-dismissed`).

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-handoffs.test.ts src/ticket-mode/board-file-writes.test.ts src/ticket-mode/units-down src/ticket-mode/pool-decisions-change.test.ts src/ticket-mode/dropped-rounds
```
