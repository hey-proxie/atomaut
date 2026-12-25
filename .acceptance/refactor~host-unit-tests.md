The unit tests of the headless pilot and of the disk gate start no program: the pilot is handed what starts a process and an in-memory git, and the disk gate's decisions are called with their facts. Their real runs are in `*.e2e.test.ts` files. `reviewer-auth-detector.test.ts` still starts 173 programs, since it runs the whole work gate once. The product's only change is that the pilot takes an optional `spawn`, which is `spawnSync` when none is given.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/trace/headless-pilot src/host/disk-headroom src/reviewer/reviewer-auth-detector.test.ts src/row-claim/claim-git.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
