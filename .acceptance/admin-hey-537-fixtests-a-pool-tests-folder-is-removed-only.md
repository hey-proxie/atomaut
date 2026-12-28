A pool keeps a register of the passes, the tracker refreshes and the run-end work it starts and does not wait for (`src/ticket-mode/pool/work-under-way.ts`). The shared pool fixture waits until it is empty before a test's folder is removed, with a limit of 10 seconds that names the work. `pool-settled-fixture.test.ts` holds a woken pass, and the refresh of a merged end, open past the end of a test.

Acceptance:
```bash
set -euo pipefail
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/work-under-way.test.ts src/ticket-mode/pool-settle/pool-settled-fixture.test.ts src/ticket-mode/pool/plans/merged-step-end.test.ts src/ticket-mode/plan-checks/declaration-wait.test.ts src/ticket-mode/pool-resume/pool-resume-owed.test.ts src/ticket-mode/pool-base-merge/pool-base-merge.test.ts
```
