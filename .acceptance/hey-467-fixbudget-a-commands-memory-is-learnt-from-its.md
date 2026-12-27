`atomaut budget run` learns a command's memory by its repository, folder and words, whatever `--name` a run gives it, and uses it when no `--memory` is given.

- A command stopped at its cap raises the figure for the next try, its message names that figure, and the run's log says it was stopped for memory.
- Its failed scope is cleared, by `budget run` or by the board's minute pass.
- A named `--memory` wins over what was measured.

The real-systemd test is not in the block: it needs a user bus. Run it with `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/command-cap.host.test.ts`.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/booking.test.ts src/ticket-mode/jobserver/budget-command-learnt.test.ts src/ticket-mode/jobserver/budget-command-hold.test.ts src/ticket-mode/jobserver/command-cap.test.ts src/ticket-mode/jobserver/command-key.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/run-scope/forget-failed-scopes.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/run-scope/live.test.ts
```
