The worktree clean-up asks git through one port, so the tests of its decisions start no program. What it removes, holds and salvages does not change, with one exception on the side of keeping: when git answers the question "where is the git directory" with nothing, the tree is inconclusive and stays, where the empty text was used as a path before.

- `src/prune-worktrees/worktree-git-cli.ts` is the only file of the clean-up that builds a git command itself; it also uses the shared questions in `src/lib/worktree-git.ts`.
- One contract runs against real git and against the in-memory stand-in, so the two are held to the same answers.
- Tests that need the real thing are in `src/prune-worktrees/*.e2e.test.ts`. That name is a convention here: no rule enforces it yet.

Acceptance:
```bash
set -euo pipefail
npx eslint src/prune-worktrees src/prune-worktrees.ts src/lib/worktree-git.ts src/packaging/prune-worktrees
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/prune-worktrees src/packaging/prune-worktrees src/packaging/git-spawn src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
