Two rare faults are gone. A `break-check` run whose scope could not start (`systemd-run` or its folder missing, no process left to give) leaves no abort listener behind, where a later abort threw a TypeError that nothing caught. A board start reads the queue of the webhook receiver from the host file once and gives it to both the source and the look for failed deliveries, where a second read could answer null after an edit and the look then read `null.seen`. For its test, a start can be given its timer and its fetch.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/break-check/limited-run.e2e.test.ts src/ticket-mode/change-hints/change-hints.test.ts src/ticket-mode/change-hints/redelivery.test.ts src/ticket-mode/change-hints/listen-source.test.ts
```
