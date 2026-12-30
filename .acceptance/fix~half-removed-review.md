On 30 December the restart for a release ended the `git worktree remove` of `~/reviews/reviewer-3218` on ai-server half way. Its `.git` was gone and 11,709 files were left. Git could not read it, so the board kept it and logged the same error at every look.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/reviewer-start-async/removal.test.ts
```

Mutation: have `isHalfRemovedAsync` answer false, and the first and third tests fail.

Consumer-declaration: none -- no host file key or contract changes.
