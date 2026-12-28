`atomaut budget` names a suite slot's holder that has no lease (HEY-546, step 2 of 2). A parked test run that named `--min-jobs` is booked again with the cores that are free, up to what it began with, instead of waiting for all of them.

Acceptance:
```bash
npx tsc --noEmit -p .
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/budget-command-slots.test.ts src/packaging/suite-slots/unleased-holders.e2e.test.ts src/ticket-mode/jobserver/parking.test.ts src/ticket-mode/jobserver/parking.e2e.test.ts src/suite-slots/unleased-holders.test.ts
```
