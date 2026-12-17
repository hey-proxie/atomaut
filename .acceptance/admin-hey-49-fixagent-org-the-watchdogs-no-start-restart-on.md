The watchdog's `no-start` restart counts from when a queued run became startable (`startableForMs`, kept by `FillLog`, worked out in `poolFigures`), through `noStartForMs` in `src/ticket-mode/no-start.ts`, not from the last run start. A run held behind a blocker no longer makes a stall, and the watchdog logs why it left such a board alone (HEY-49).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/watchdog.test.ts src/ticket-mode/pool-figures.test.ts src/ticket-mode/fill-log.test.ts
```

Mutation: put `watchdog.ts` back to `origin/main`'s version and 6 of the new watchdog tests fail (the 15.5 min restart with a run startable for 30 s).

Consumer-declaration: none -- no host file key or contract changes. `/api/health`'s `runs` gains two optional keys, `startableForMs` and `queued`.
