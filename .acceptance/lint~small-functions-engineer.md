The parts of the older row system and the ticket pool that this pull request splits are in files under 500 lines and short functions, with no change in behaviour, and the ignore list no longer holds what that cleared. 18 files in these folders are still over 500 lines and stay on the ignore list; the pull request names them, and the last pull request of this series splits them.

Acceptance:
```bash
set -euo pipefail
npx eslint src/work-gate src/wake src/row-claim src/engineer-route src/org-health src/ticket-mode
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool src/work-gate-lane-reads src/row-claim src/packaging/org-health.test.ts src/packaging/pr-open-region.test.ts
```
