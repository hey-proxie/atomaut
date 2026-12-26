The tests of `src/ticket-mode` that are named after none of its modules are in thirteen folders inside it, named after what they are about; the three of the board page's server join `ui-server`. No test title is gone.

Acceptance:
```bash
set -euo pipefail
for f in src/ticket-mode/{board-route-hooks,command-hooks,stop-hooks,run-history,loop-load,run-stops,partial-pulls,review-rounds,plan-checks,request-threads,published-defaults,board-server,ui-server}; do [ "$(ls "$f" | grep -vc '\.types\.ts$')" -le 20 ]; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-load/loop-load-routes.test.ts src/ticket-mode/request-threads/request-thread-guard.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts src/ticket-mode/published-defaults/readme-pages.test.ts src/ticket-mode/settings/settings.test.ts
```
