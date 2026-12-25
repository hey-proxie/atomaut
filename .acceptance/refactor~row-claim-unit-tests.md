The tests of claiming a ticket (overlap, yields, one ticket per worker, stale rules, branches and worktrees, refusal records) run the claim in process against an in-memory git and code host, each held to real git by one list of cases. Eight faults no test caught are now caught, a lost claim race among them. `wake-spare-teardown.test.ts` still starts 189 programs and `wake-one-row.test.ts` 62. The product's only change is that `runCommand` in `src/row-claim.ts` is exported.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/row-claim src/claimed-region-overlap.test.ts src/region-paths/project-tree.e2e.test.ts src/packaging/row-claim src/packaging/spare-claim-recorded-at-claim.test.ts src/packaging/wake-spare-teardown src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
