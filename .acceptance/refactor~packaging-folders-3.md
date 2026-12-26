192 files of `src/packaging` are in folders: eleven new ones (board, check-changed, gh-calls, gh-identity, gh-wrapper, row-claim, wake-budget, wake-orders, wake-session, wake-spare, work-tick) and the older board-snapshot, row-file, shadow-window, wake and wake-drain. No test title is gone, and no assertion changed but for the paths in it.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/packaging | grep -v / | grep -cE '^(check-changed|row-claim|row-file|work-tick|gh|shadow-window|board|wake)[-.]')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/check-changed/check-changed-declarations.test.ts src/packaging/gh-identity/gh-token-jobs.test.ts src/packaging/row-file/row-file-bare-rstest-run.test.ts src/packaging/acceptance-commands/closure-requirements.test.ts src/packaging/acceptance-commands/declaration-headers.test.ts
```
