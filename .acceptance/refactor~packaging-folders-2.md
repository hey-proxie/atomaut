124 files of `src/packaging` are in twelve folders of their own: auto-arm, blocking-calls, changeset-sweep, door, gh-read-cache, pr-hold, pr-open, pr-owner, reviewer, stranded-branches, trace and ui-asset. No test title is gone, and no assertion of a moved test changed; only paths did.

The history check of `work-gate/host-drift-and-history-population.test.ts` judges a file that only moved by its own name, so its new folder is not declared as a whole. A new test there holds that.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/packaging | grep -v / | grep -cE '^(auto-arm|blocking-calls|changeset-sweep|door|gh-read-cache|pr-hold|pr-open|pr-owner|reviewer|stranded-branches|trace|ui-asset)[-.]')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/reviewer/reviewer-door-install.test.ts src/packaging/pr-open/pr-open-runs-every-ci-body-report.test.ts src/packaging/changeset-sweep/changeset-sweep-run.e2e.test.ts src/packaging/door/door-refuses-stale-head.test.ts
```
