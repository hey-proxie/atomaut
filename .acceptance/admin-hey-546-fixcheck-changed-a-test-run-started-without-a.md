A whole test run started with no lease asks for its cores first, then takes its suite slot (HEY-546, step 1 of 2). `check:changed`, `suite-slots.ts suite` and `run`, and a whole `rstest run` start themselves again under `atomaut budget run --wide`. A run that waits for a slot holds neither a slot nor cores.

Acceptance:
```bash
npx tsc --noEmit -p .
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/suite-slots/leased-start.test.ts src/suite-slots/parked-lease.test.ts src/packaging/check-changed/check-changed-lease.e2e.test.ts src/packaging/suite-slots/leased-run.e2e.test.ts src/packaging/suite-slots/suite-slots-entry.e2e.test.ts src/ticket-mode/jobserver/parking.e2e.test.ts src/break-check/share.test.ts
```
