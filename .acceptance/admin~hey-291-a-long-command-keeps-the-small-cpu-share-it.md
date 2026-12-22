`budget run --elastic` opts a long command in to asking for its present share of the cores with `budget share --running=<n>` (HEY-291). The lease grows after a minute of calm, shrinks at once on a busy host, shares evenly with other elastic leases, never passes the memory floor or the reserve for short work, and what it grew by is lent to starts of runs and waiting asks. A restarted board takes such a lease back on. `atomaut budget` and the `budget` tool mark a lease that has long held far less than it could.

`src/ticket-mode/jobserver/desk-elastic.test.ts` proves the ticket's before-merge lines on a made-up host and clock; `budget-command.test.ts` runs `budget run --elastic` over a real socket and sees `share` rise from 3 to 12.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-elastic.test.ts src/ticket-mode/jobserver/elastic.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/host-pressure/admission.test.ts src/mcp/budget-tool.test.ts
```
