A run declaring 12 jobs at 2 GB each on a host with 10 GB free is admitted with 4 jobs and 8 GB, and told the number (HEY-246). The pressure relief never freezes a run that drives the fleet and freezes the largest other run by memory plus swap. The board ends the processes a finished run left in its worktree (two passes, SIGTERM, then SIGKILL).

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/host-pressure/fleet-drivers.test.ts src/ticket-mode/host-pressure/relief.test.ts src/ticket-mode/run-scope/end-left-processes.test.ts
```
