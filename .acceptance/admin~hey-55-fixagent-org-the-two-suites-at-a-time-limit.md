## What

Every test run on the host takes one of the two suite slots (HEY-55). Both rstest configs hold a slot for their own process before a worker starts, so a bare `rstest run` is limited like `check:changed` is. A waiting run names each holder's ticket. Typechecks take no slot and run at `nice -n 15 ionice -c 3`.

## Acceptance

```bash
set -e
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.test.ts src/packaging/suite-slots.test.ts src/work-gate/gate-runs-wait-for-no-slot.test.ts
node src/suite-slot-hold.ts report --hours 1
```
