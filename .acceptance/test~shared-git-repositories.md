Tests that need a git repository build it once in a file and give each test a folder copy (`src/lib/copied-repository-fixture.ts`), instead of starting `git` for each step of each test. The first groups that use it are the prune tests, the base-merge and blocker tests of the pool, and the reuse tests of `check:changed`. The product does not change.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/copied-repository-fixture.test.ts src/packaging/prune-worktrees src/prune-worktrees-closed-row.test.ts src/packaging/check-changed-reuse.test.ts
```
