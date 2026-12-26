The loose claim, close, acceptance, CI, org-health, org-retro, prune, row and work-tick tests of `src/` are in folders of `src/packaging` named after what they are about. No test title is gone.

Acceptance:
```bash
set -euo pipefail
[ "$(ls src | grep -cE '^(row-claim|closed|acceptance|ci|org-retro|prune-worktrees|stuck-row|work-tick)-.*\.test\.ts$')" = 0 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/acceptance/acceptance-primary-checkout.test.ts src/packaging/row-claim/row-claim-writes.test.ts src/packaging/host-project/no-project-names.test.ts src/packaging/ci-workflow/ci-job-limits.test.ts
```
