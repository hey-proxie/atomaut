The compile-cache clean-up sets aside a used version's folder whose index is over 64 MB: it renames it to its doomed name, empties it whole at the usual pace, and `board_status` says when.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/compile-cache/set-aside.test.ts src/compile-cache/compile-cache.test.ts src/mcp/host-lines.test.ts src/ticket-mode/board-routes/host-route.test.ts
```
