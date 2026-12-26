186 files of `src/packaging` are in folders named after what they are about: 33 new folders and twelve that were there. No test title is gone, and no assertion changed but for the paths in it.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/packaging | grep -v / | grep -cE '^(arm-pr|outside-arm|carry-branch|dora|hand-fix|plan-git|programs-start|prune|tests-never)[-.]')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/check-changed/check-changed-declarations.test.ts src/packaging/tests-isolation/tests-never-write-the-live-state-directory.test.ts src/packaging/tests-isolation/tests-never-write-the-real-bin-directory.test.ts src/packaging/outside-arm/outside-arm.test.ts src/packaging/merge-queue/queue-stalled.test.ts src/lib/blank-comments-callers.test.ts
```
