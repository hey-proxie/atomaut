The unit tests of a ticket's claim on its branch, the worktrees a run is given, the `worktree` command, and the checkout mover, and the carrying and rebasing of a stack that this change converts start no program: they run on a git kept in memory. That git refuses by name any command or option it does not know, and the `claim-git*.e2e.test.ts` files put the same cases to it and to real git. The product takes one optional answer, the git `src/ticket-mode/worktree-command.ts` runs, and otherwise does what it did.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/row-claim src/ticket-mode/worktree-ready src/ticket-mode/project-checkout src/packaging/carry-branch src/ticket-mode/stacked-pulls src/ticket-mode/unrouted-waits src/ticket-mode/worktree-command src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts src/packaging/git-spawn-classification.test.ts
```
