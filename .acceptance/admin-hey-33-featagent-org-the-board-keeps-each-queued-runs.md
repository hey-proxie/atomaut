The board keeps each UTC day's queued waits in `<stateDir>/tickets/wait-days.json`, and `agent-org doctor` shows the last 7 days of it (HEY-33): each day's longest wait, a warning for a wait of more than 2 hours on a merged pull request's files, and no pass or fail for the week on fewer than 7 covered days.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/wait-days src/install/doctor-wait-days.test.ts src/install/doctor.test.ts
```

Mutation: remove the `noteWaitDay(ctx, next, at);` line from `noteWaits` in `src/ticket-mode/pool-watch.ts`, and the restart case in `wait-days/file.test.ts` fails; remove the `waitDayRows` spread from `diagnose`, and the doctor case in `doctor.test.ts` fails.
