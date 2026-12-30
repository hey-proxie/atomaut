`src/mcp/needs-attention.ts` puts the items in one order, and each kind of item it worked out itself is a module of `src/mcp/attention/`. The code is moved, not rewritten, except where this list says so. All 35 tests of the file stay in it, because each reads the whole list and its order. `STUCK_MINUTES` is in `attention/stuck-limit.ts` now, and `src/ticket-mode/pool-reviewers/` imports it from there, as it did from this file. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/mcp/attention/lanes.test.ts src/mcp/attention/long-wait.test.ts src/mcp/attention/queue/queue-stalled.test.ts src/mcp/attention/unblocked-idle.test.ts src/mcp/needs-attention.test.ts
```
