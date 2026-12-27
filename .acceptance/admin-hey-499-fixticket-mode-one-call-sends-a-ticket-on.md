One `retry` sends on a ticket that stopped at its plan: the board closes the finished planning run's workspace itself, unless a worktree holds a commit or a changed file, and then refuses naming what it found. An item's `act` names only calls the board takes in the run's present state.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/plan-stops src/mcp/needs-attention.test.ts src/ticket-mode/dead-blockers
```
