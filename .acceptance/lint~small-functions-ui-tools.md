The clean-up of old worktrees and temporary folders, the repository's scripts and part of the board page are split into files under 500 lines and short functions, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint src/prune-tmp src/prune-worktrees src/stranded-branches.ts scripts .github/scripts ui/src ui/test
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/prune-tmp src/prune-worktrees src/packaging/prune-tmp src/packaging/prune-worktrees
cd ui && npx tsc --noEmit -p tsconfig.json
```
