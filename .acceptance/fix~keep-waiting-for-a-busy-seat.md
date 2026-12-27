A message queued for a busy liaison is delivered by a later try, the listener tries every minute until it ends, and a try with nothing queued asks herdr nothing.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/seat/seat-drain.test.ts src/messaging/listen/queued-retry.test.ts src/messaging/converse/live-delivery.test.ts src/messaging/listen.test.ts
```
