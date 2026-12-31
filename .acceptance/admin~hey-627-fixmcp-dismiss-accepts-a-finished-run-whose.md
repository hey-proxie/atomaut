The MCP tool `dismiss` is refused for a finished run whose ticket has an open pull request that only the code host knows of, and when the code host cannot be asked. The card's Dismiss does not ask.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/tickets/dismiss-open-pull src/ticket-mode/pool/plans/pool-naming-adoption.test.ts src/mcp/action-tools.test.ts src/ticket-mode/server/queue-run-actions.test.ts src/ticket-mode/plan-stops/act-is-accepted.test.ts
```
