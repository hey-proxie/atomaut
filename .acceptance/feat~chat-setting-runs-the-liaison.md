On a host with a project, the chat setting starts and stops the liaison as it does the listener.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/ticket-mode/liaison/seat.test.ts src/seat/seat-session.test.ts src/seat/seat-drain.test.ts
```
