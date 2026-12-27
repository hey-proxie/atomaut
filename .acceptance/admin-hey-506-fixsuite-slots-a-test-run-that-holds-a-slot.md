A run that holds a suite slot and does nothing for 3 minutes is ended, a waiter behind its own run is told so, the slots are a figure with an error line for each idle end, and a check that waits for a slot keeps no cores booked (HEY-506).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slots/suite-slot-idle.e2e.test.ts src/packaging/suite-slots/suite-slot-own-run.test.ts src/packaging/suite-slots/suite-slot-inside.e2e.test.ts src/packaging/suite-slots/suite-slot-idle-look.e2e.test.ts src/ticket-mode/suite-slot-figures/figures.test.ts src/ticket-mode/suite-slot-figures/publish.test.ts src/ticket-mode/jobserver/budget-command-lease-wait.test.ts src/ticket-mode/server/budget-waits-wiring.test.ts src/ticket-mode/jobserver/parking.test.ts src/ticket-mode/jobserver/parking.e2e.test.ts src/suite-slots/parked-lease.test.ts src/packaging/suite-slots/suite-slot-looks.e2e.test.ts src/packaging/suite-slots/suite-slot-waiting.e2e.test.ts src/suite-slots/suite-slot-lock.test.ts
```
