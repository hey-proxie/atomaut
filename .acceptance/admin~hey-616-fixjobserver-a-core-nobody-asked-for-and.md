A core that no caller named and that its lease has not used for 60 seconds is lent instead of booked (`jobserver/loans.ts`). The tests below cover the desk, break-check, the CPU quotas and the process-tree CPU figure. The test on a real host, `loans.host.e2e.test.ts`, is not in the block: it needs a user systemd bus and takes over a minute.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-loans.test.ts src/ticket-mode/jobserver/desk-idle-cores.test.ts src/ticket-mode/jobserver/budget-command/show.test.ts src/break-check/held-cores-lent.test.ts src/ticket-mode/host-pressure/lease-trees.test.ts
```
