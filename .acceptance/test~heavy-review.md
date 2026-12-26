The unit tests of the reviewer-auth detector, the door's stale-head check, the secondary-burst limits and the changeset-on-push gate start no program. The detector's two gate tests run the gate's entry in the test process with every program answered. The shell scripts' own cases run in `*.e2e.test.ts` files of at most 50 programs each. No product file changes.

Acceptance:
```bash
set -euo pipefail
ATOMAUT_SPAWN_LIMIT=1 pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/reviewer/reviewer-auth src/packaging/door/door-refuses-stale-head src/packaging/door/door-stale-head-mutants src/packaging/gh-reads/gh-secondary-burst src/packaging/ci-workflow/ci-changeset-on-push src/host/disk-headroom.e2e.test.ts src/packaging/ratchets/spawn-limits-ratchet.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts
```
