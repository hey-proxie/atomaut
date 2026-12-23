A wide `budget` request is no longer held off for ever by smaller ones (HEY-306). `budget run` and `budget acquire` take `--min-jobs=<n>`; an ask that names `--jobs` and has waited 3 minutes may start on half of them; after that, cores that come free are kept for the oldest ask that still does not fit (one-job asks may pass, two leases at a time). `atomaut budget`, its `--json`, the `budget` tool and `GET /api/budget` list the asks that wait, and the card of a run says what its command waits for.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/reservation.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/mcp/budget-tool.test.ts src/ticket-mode/budget-waits/card.test.ts src/ticket-mode/board-thread.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/desk-elastic.test.ts
npm run typecheck
```

Mutation: make `#reservation()` in `src/ticket-mode/jobserver/desk.ts` answer null and both "small asks keep coming" cases of `reservation.test.ts` fail.

Consumer-declaration: none -- no host file key changes; `acquire` on the jobserver's socket takes an optional `minJobs`, and `waiting` is left out of every answer when nobody waits.
