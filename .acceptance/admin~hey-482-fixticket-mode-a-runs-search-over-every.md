A pull request reviewer, on Claude Code or on Codex, and `ticket:review-local` are given a hook that refuses a recursive search of the home folder, a folder of clones, the worktree root, the tickets folder, the home folder's caches, the folder of the review checkouts or a data folder at its top, before it starts (HEY-482, step 2 of 2).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/search-hook.test.ts src/ticket-mode/reviewer-gate/search-hook.e2e.test.ts src/ticket-mode/wide-search
```
