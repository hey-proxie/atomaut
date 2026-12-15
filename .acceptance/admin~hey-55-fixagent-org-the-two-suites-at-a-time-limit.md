## What

Every test run on the host takes one of the two suite slots (HEY-55). Both rstest configs hold a slot for their own process before a worker starts, so a bare `rstest run` is limited like `check:changed` is. A waiting run names each holder's ticket. Typechecks take no slot and run at `nice -n 15 ionice -c 3`.

## Acceptance

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slot-hold.test.ts src/packaging/suite-slots.test.ts
node src/suite-slot-hold.ts report --hours 1
```

The tick's deferral has its own test, `src/work-gate/gate-runs-wait-for-no-slot.test.ts`. It is not in the block above because the acceptance job has no token and the test's imports reach one; CI runs it with the whole suite.
