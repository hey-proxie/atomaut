The board, its tools and its pages say "nothing" in one way: a field with no value is left out, `null` stands alone where a field is always there, and a record that could not be read says so in words. Files on disk and answers from a board one release older are read as before.

Acceptance:

```bash
set -euo pipefail
if grep -rnE 'eslint-disable.*ts-no-null-and-undefined' src/mcp src/ticket-mode/after-merge src/ticket-mode/instance-health src/ticket-mode/board-routes src/ticket-mode/board-view src/ticket-mode/queue-view src/ticket-mode/pull-routes src/install ui/src; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/received.test.ts src/mcp/board src/mcp/check-in src/mcp/attention src/mcp/pull-requests src/ticket-mode/after-merge src/ticket-mode/instance-health src/ticket-mode/watchdog.test.ts src/ticket-mode/pool-start/pool-figures.test.ts src/ticket-mode/pool/idle-runs
```
