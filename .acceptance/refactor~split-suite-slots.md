Three files over 300 lines, which record the test suites that run and hold their slots, are split by responsibility, and each keeps its path. The code is moved, not rewritten, except where this list says so. Three functions of `suite-slot-record.ts` call a named part for what they worked out in place: `isInSlot`, `parentOf` and `readProcess`. They read the same files in the same order. The synchronous calls stay in `suite-slot-record.ts` and `suite-slots-program.ts`, so their recorded counts are unchanged. Two entries of the list of programs that are not git name the module that now starts them. The comment on `endHolder` was out of date and says now when the slot is free. The tests of the lock table and of the report moved beside their modules. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/suite-slots/leased-start.test.ts src/suite-slots/local-admission.test.ts src/suite-slots/named-files.test.ts src/suite-slots/parked-lease.test.ts src/suite-slots/suite-slot-hold-program/slot-report.test.ts src/suite-slots/suite-slot-record/lock-table.test.ts src/suite-slots/suite-slot-wait-report.test.ts src/suite-slots/unleased-holders.test.ts src/break-check/give-way.test.ts src/ticket-mode/jobserver/budget-command-suite.test.ts src/ticket-mode/suite-slot-figures/figures.test.ts src/ticket-mode/suite-slot-figures/publish.test.ts
```
