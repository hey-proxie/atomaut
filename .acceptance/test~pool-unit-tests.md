The worker pool has no git of its own any more: whoever makes a pool names one, and the type checker refuses a pool without it. The server names the same git as before. Tests that ran the real git unseen get a stand-in that answers as git does outside a repository; the tests that need a real repository name the real git.

Three readers outside `PoolDeps` keep their own default, on purpose for a later step: `reviewer-start-async`, `reviewer-gate-sync` and `unrouted-waits/running.ts`. `makeWorktree` holds the default for the command line.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/git-stand-in.test.ts src/ticket-mode/pool/standoff/pool-feedback-round-end.test.ts src/ticket-mode/project-checkout src/packaging/spawn-limits-ratchet.test.ts
```
