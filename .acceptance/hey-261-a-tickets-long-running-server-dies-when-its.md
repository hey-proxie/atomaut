A ticket owns its long-running processes: `atomaut process start|list|log|restart|stop` runs a named command in a systemd user service of the ticket's own, with a required time limit. A supervisor in the unit tries it 4 times at most and ends it at the limit; the board logs each step, tells the run, and stops what an ended ticket left. The hook's refusal of host services names the command, and so does every brief.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticket-process src/ticket-mode/hook-host-services.test.ts src/ticket-mode/brief-common-shell.test.ts src/ticket-mode/run-scope/end-left-processes.test.ts
```

On a Linux host with a user systemd bus, the same over real units (about half a minute):
```bash
ATOMAUT_HOST_TESTS=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticket-process/process.host.test.ts
```

Mutation: remove the `keepTicketProcesses(ctx)` call in `keepRunsCapped` (`src/ticket-mode/pool-readopt.ts`), and the "stopped on the second pass" cases of `pass.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
