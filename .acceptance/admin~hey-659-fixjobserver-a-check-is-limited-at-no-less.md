`budget run` limits a `check:changed` at no less than 5.5 GB instead of 4.5 GB, so its tests are not stopped for memory (HEY-659).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/budget-command-suite.test.ts src/ticket-mode/jobserver/suite-memory.test.ts src/ticket-mode/jobserver/booking/worker-memory.test.ts src/ticket-mode/jobserver/budget-command-killed.test.ts
```
