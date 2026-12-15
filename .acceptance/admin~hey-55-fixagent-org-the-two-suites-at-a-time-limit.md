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

## After merge

The Done-when line "Merged, and the board log shows no moment with more than two suites running over a day." cannot be run from this branch. The block above does not prove it.

- **Who runs it:** a verifier run (an `agent` check), which the board starts once a release with this change is installed on the host. Not the author, the reviewer or a person. The ticket records this under "Decisions (the planner, 2026-12-15)".
- **Command:** `node ~/.agent-org/tool/current/src/suite-slot-hold.ts report --hours 24`, on the host, as the account that runs the board. Not inside a sandbox with its own pid namespace: it sees no other process there, so it could pass wrongly.
- **Pass:** over a day of real runs, both "most slots held" and "most suites at one moment" are 2 or less, and there is no `outside a slot` line. A report with `slotted runs: 0` shows nothing either way.
- **Window:** 7 days. The verifier records passed or failed, with the report's output as evidence.
- **If a run is outside a slot:** check its checkout. One branched before this change merged takes no slot.
