# A command that names no cores books what it was seen to use (HEY-581)

The board keeps, beside each command's learnt memory, the most cores its scope used between two looks. `budget run` of a command that named no cores is booked the highest of its last 5 counted runs plus one core, with the workers and memory it would have had, and its lease grows when it is busy.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/jobserver/learnt-cores.test.ts src/ticket-mode/jobserver/desk-learnt-cores.test.ts src/ticket-mode/jobserver/budget-command-learnt-cores.test.ts src/ticket-mode/jobserver/idle-cores.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/board-figures/budget-figures.test.ts src/monitoring/what-holds-us-back.test.ts
```
