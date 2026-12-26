The unit tests `update-from-own-unit`, `serve-ticket-only-host`, `outcome-clock` and `outcome-clock-feed` start no program. Their cases that need a real process run in `*.e2e.test.ts` files of at most 50 programs each. `request-thread-load.test.ts` is unchanged and keeps its entries: it is a load test of real threads, ports and process groups. No product code changes, except the file names in three comments.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/install/update/update-from-own-unit src/ticket-mode/board-server/serve-ticket-only src/packaging/outcome-clock/outcome-clock src/ticket-mode/settings/settings.test.ts src/packaging/ratchets/spawn-limits-ratchet.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts
```
