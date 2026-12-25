The tests of the test tooling (the changed-file planner and its reuse, the check stamp, the pin ratchet, removed test titles, the selection bench) ask in-memory stand-ins for git, and one list of cases for each holds its stand-in to real git. Six files leave the list of heavy tests. The suite-slot tests and the repeating-lines test still start real programs. The code runs the same git commands as before, except that the selection bench names the two commits of its ancestor check to `git merge-base` in the other order, which has the same answer.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/check-stamp.test.ts src/lib/pin-git.e2e.test.ts src/packaging/check-changed-reuse.test.ts src/packaging/pin-ratchet.test.ts src/packaging/plan-git.e2e.test.ts src/packaging/selection-bench.test.ts src/packaging/spawn-limits-ratchet.test.ts src/test-titles
```
