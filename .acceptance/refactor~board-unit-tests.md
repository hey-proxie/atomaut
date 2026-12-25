The unit tests of `pr:open`'s verify stamp and of the tick's cost line start no program: they call the functions the commands are made of. Their real runs are in `*.e2e.test.ts` files. `org-health.test.ts`, `request-thread-load.test.ts` and `serve-ticket-only-host.test.ts` are left as they are. The product's only change is that `src/work-tick.ts` exports two functions it already had.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/pr-open-requires-verify-stamp src/packaging/verify-stamp-project src/work-tick-cost src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
