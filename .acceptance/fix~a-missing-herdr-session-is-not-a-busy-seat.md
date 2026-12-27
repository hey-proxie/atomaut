The minute-by-minute retry of a queued chat message logs why it waits once, and never herdr's raw error.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/seat/seat-drain.e2e.test.ts src/seat/seat-drain.test.ts src/agents/herdr-agents.test.ts src/messaging/listen/queued-retry.test.ts
```
