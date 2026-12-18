# HEY-187: a run's declared wait on a fleet job ends when the job does

The board reads a fleet job through `tickets.fleetCommand`, the job service's client as an argv list (`["fleet"]` by default), reads its status past a `pnpm` banner, and says once in its log, after three unreadable reads in a row, which setting to change. A stub job that finishes early wakes the worker once, within two polls, long before the declared time; an unreadable client still leaves the declared time as the bound.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-early.test.ts src/ticket-mode/pool-wait.test.ts src/ticket-mode/wait-on/ src/ticket-mode/settings.test.ts src/ticket-mode/config-schema.test.ts src/packaging/git-spawn-classification.test.ts
```
