The services guide and every run's brief say what step 1 of HEY-294 built (step 2 of 2): a run's `atomaut budget run` command is held to its lease and headroom, the session bus is off in a run, and leftover browser scopes are stopped.

The brief's sentence is asserted by `brief-common-shell.test.ts`. The behaviour the guide describes is step 1's and is covered by the other files. `src/ticket-mode/jobserver/command-cap.host.test.ts` proves it on real systemd; it skips unless `ATOMAUT_HOST_TESTS=1` is set on a Linux host with a user bus: `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/ticket-mode/jobserver/command-cap.host.test.ts`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/brief-common-shell.test.ts src/lib/session-bus.test.ts src/ticket-mode/jobserver/command-cap.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/run-scope/end-left-browsers.test.ts src/ticket-mode/ticket-process/command.test.ts src/session-tmp.test.ts
```
