`prune-worktrees.ts` started in a directory that is in no git repository prints one line that says so and exits 0. A repository that git cannot read still makes it fail.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/prune-worktrees
```
