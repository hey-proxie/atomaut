A lease whose command named no `--jobs` and is not one process gives back the cores its own scope did not use over 3 minutes, keeps what it used and a margin, and grows again when its quota stops it, cores are free and the host has been calm for 60 s. A lease that named `--jobs` keeps its cores, and `atomaut budget` says which lease gave cores back and which named its cores and is mostly idle (ADR 0041).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/idle-cores.test.ts src/ticket-mode/jobserver/desk-idle-cores.test.ts src/ticket-mode/jobserver/budget-command-idle-cores.test.ts src/ticket-mode/jobserver/booking.test.ts src/ticket-mode/jobserver/wide.test.ts src/ticket-mode/jobserver/called-back.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/cpu-limits/limits.test.ts
```

Mutation: take the `watchedUse` line out of the sweep in `src/ticket-mode/jobserver/desk.ts`, and `desk-idle-cores.test.ts` fails at "shrinks to that and a margin".

Consumer-declaration: none -- no host file key or contract changes; the budget reply gains one optional field.
