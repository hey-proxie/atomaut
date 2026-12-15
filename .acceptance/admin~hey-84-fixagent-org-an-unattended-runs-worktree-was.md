HEY-84: the worktree prune keeps a ticket-mode worktree while the board's queue has its ticket unsettled or its run live, and `ticket:worktree` attaches the ticket's own branch again when its folder is gone.

The block runs typecheck and lint, then the tests of the two halves, then the prune's existing tests. Everything runs on git repositories the tests build in temporary directories.

The ticket's lines, and what proves each in this block:

- A run can lose its checkout in mid-work: `src/prune-worktrees-ticket-hold.test.ts` (a merged tree and an unmerged one are kept while the ticket is unsettled, and removed once it is completed; the command turns the hold on) and `src/ticket-mode/worktree-hold.test.ts` (a live run holds its tree; an unreadable queue holds every ticket tree).
- A retry cannot get its own branch back: the `is attached again` cases of `src/ticket-mode/worktree.test.ts`, and `a retry whose folder the prune removed gets the ticket's branch back` (`src/ticket-mode/worktree-command.test.ts`). A branch checked out elsewhere is still refused (`worktree.test.ts`).

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/prune-worktrees-ticket-hold.test.ts src/ticket-mode/worktree-hold.test.ts src/ticket-mode/worktree.test.ts src/ticket-mode/worktree-command.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/prune-worktrees.test.ts src/prune-worktrees-open-pr.test.ts src/prune-worktrees-closed-row.test.ts src/prune-worktrees-commits-only.test.ts
```
