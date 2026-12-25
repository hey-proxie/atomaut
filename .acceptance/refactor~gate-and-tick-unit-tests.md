The unit tests of the work tick, of what `wake` does at its end and of the retro's journal budget start no program. They call the tick and wake in the test's own process, and the real programs are run by `*.e2e.test.ts` files, except for the four files that still run the whole work gate or the `row-claim` command: `repeating-lines`, `outcome-clock`, `outcome-clock-feed` and `drain-claim`. The tick does what it did: `src/work-tick.ts` asks for its programs, its roster and its exit through one object, `TickHands`, whose real one starts what was started before.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/work-tick-process src/work-tick-cost/gate-spans src/wake-reviewer-dead src/packaging/tick-heartbeat src/packaging/tick-survives src/packaging/wake-escalation-answered src/packaging/wake-one-row src/packaging/work-tick-completion src/packaging/org-retro-tick-budget src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
