The unit tests of the three auto-arm refusals, of the stranded branches and of the check gate start no program. The sweep's are run in this process over a stand-in `gh`, and the others over an in-memory git; their real runs are in `*.e2e.test.ts` files. The product changes in two places, with the same messages, exit statuses and arguments: `src/pulls/auto-arm-sweep.ts` exports the sweep as `runSweep`, which returns the exit status that `main` ends with, and `src/ticket-mode/hook/check-gate.ts` asks git through a port a test can substitute.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/github/rows/arm-refuses plugins/github/rows/pipeline-lane-authorship src/packaging/stranded-branches src/ticket-mode/hook/check-g src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
