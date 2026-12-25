HEY-398: after a boot or a herdr restart, a run waiting on a background command of its own is woken once with what happened; Claude Code's resume menu is answered with its summary; a waiting run is not shown as active now.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-resume src/ticket-mode/stalls/detect.test.ts src/ticket-mode/board-routes/run-changes-route.test.ts src/ticket-mode/pane-screen
```
