How many programs the `serve-ticket-only-*` end-to-end files start no longer depends on how fast the machine is. The board they start, and the node processes it starts, are answered for `gh`, `herdr` and every other program in the process that asks. The one case that needs a real `gh` child, in `serve-ticket-only-stop.e2e.test.ts`, still has it.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx eslint src/ticket-mode/board-server
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-server/serve-ticket-only src/ticket-mode/settings/settings.test.ts
```
