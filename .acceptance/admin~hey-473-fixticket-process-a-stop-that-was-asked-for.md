`atomaut process stop` ends inside its unit's stop time (HEY-473): the supervisor kills what is left at a deadline on a clock, the unit has 20 seconds to stop, and the record says that the process was killed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticket-process/end-others.test.ts src/ticket-mode/ticket-process/record.test.ts src/ticket-mode/ticket-process/command.test.ts
```

The four stops over real units are in `process.host.test.ts`, which makes systemd units: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticket-process/process.host.test.ts` on a Linux host with a user systemd bus.

Mutation: make `endOthers` count its waits instead of reading the clock, and the first test of `end-others.test.ts` fails.
