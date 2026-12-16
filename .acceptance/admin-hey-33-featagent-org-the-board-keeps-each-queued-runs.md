The board keeps each UTC day's queued waits in `<stateDir>/tickets/wait-days.json`, and `agent-org doctor` shows the last 7 days of it (HEY-33): each day's longest wait, a warning for a wait of more than 2 hours on a merged pull request's files, and no pass or fail for the week on fewer than 7 covered days.

For a files wait near 2 hours the board also asks the code host, at most every 10 minutes; two reads 10 minutes apart that say merged while the run waits mark the wait merged, unless the holder is at work or an unmerged pull request of its changes the same file (the ticket's Decisions entry of 2026-12-16).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/wait-days src/install/doctor-wait-days.test.ts src/install/doctor.test.ts
```

Mutation: remove the `noteWaitDay(ctx, next, at);` line from `noteWaits` in `src/ticket-mode/pool-watch.ts`, and the restart case in `wait-days/file.test.ts` fails; remove the `waitDayRows` spread from `diagnose`, and the doctor case in `doctor.test.ts` fails.
