A person parks their own After-merge check until a date at most 90 days on, with why it waits (`record_check` with `later`, or Later on the Runs page). Until that day it is listed under Watching; on the day it is back under Needs you.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/ticket-mode/after-merge/park.test.ts src/ticket-mode/after-merge/dispatch.test.ts src/mcp/tickets/record-check-tool.test.ts \
  src/mcp/attention/person-checks.test.ts src/mcp/check-in/person-checks.test.ts
pnpm ui:build
pnpm exec rstest run --config ui/rstest.config.ts ui/src/runs/after-merge-list.test.tsx
```
