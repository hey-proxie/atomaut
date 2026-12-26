84 files of `src/packaging` are in 19 new folders named after what they are about. No test title is gone, and no assertion changed but for the paths in it.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/packaging | grep -v / | grep -cE '^(repeating-lines|review-tree|selection|shadow-reads|shadow-state|shared-stash|stuck-escalation|tick|tracker|verify-stamp|waiting|workflow|worktree)[-.]')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/waiting-rows/waiting-language-rule.test.ts src/packaging/tracker-writes/tracker-leak-refusal.test.ts src/packaging/workflow-runs/workflow-run-liveness.test.ts src/packaging/merge-guard/merge-guard-checks-rule.test.ts src/packaging/worktree/worktree-scopes.test.ts
```
