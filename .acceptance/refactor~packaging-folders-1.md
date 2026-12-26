102 files of `src/packaging` are in eight folders of their own: merge-guard, org-health, org-retro, release, suite-slots, tool-version, trunk and update-primary. No test title and no assertion changed; only the paths did.

Acceptance:
```bash
set -euo pipefail
[ "$(ls src/packaging | grep -cE '^(merge-guard|org-health|org-retro|release|suite-slots?|tool-version-agreement|trunk|update-primary)[-.]')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/trunk/trunk-revert.test.ts src/packaging/merge-guard/merge-guard.test.ts src/packaging/update-primary/update-primary.test.ts src/lib/blank-comments-callers.test.ts
```
