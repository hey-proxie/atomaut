`atomaut process start` does not have `${NAME}` in its command replaced by systemd: the command reaches the supervisor through `spec.json`, and the unit's command line holds only node, the supervisor and the process's folder. Tests now hold that, in memory and against real systemd (HEY-521). No production code changes.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticket-process/command.test.ts
```

On a host with a user systemd bus, the real-systemd test is `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test --test-name-pattern=HEY-521 src/ticket-mode/ticket-process/process.host.test.ts`. It must be reported as passed, not skipped.

Mutation: in `src/ticket-mode/ticket-process/command.ts` put `...spec.command` before `directory` in the array `unitArguments` returns, and the HEY-521 test in `command.test.ts` fails.
