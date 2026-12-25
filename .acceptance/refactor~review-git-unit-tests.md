The unit tests of the reviewer's diff, its fetch of a head, the primary checkout's update and the row walk start no program: each runs over an in-memory git, and an end-to-end test runs one list of cases against that stand-in and against real git. `named-project-tree.test.ts` still starts 127 programs, since the running test runners are what it tests. The product's only change is that `moveRequestedPrimary` in `src/update-primary.ts` is exported and can be handed what it reads and runs; the command hands it the same as before.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/review-diff src/ticket-mode/reviewer-gate/review-git-memory.e2e.test.ts src/ticket-mode/reviewer-gate/review-head-fetch.test.ts src/packaging/update-primary src/packaging/row-reachability/region-walk src/packaging/row-reachability/row-git-memory.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
