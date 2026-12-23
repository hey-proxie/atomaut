The board reads a person's hold on a pull request (a draft or a manual dequeue), says so on the run's card, keeps `hold:board` on it and asks the arm bot for nothing until it lifts, and `auto-arm.yml`'s `arm-approved` job skips it (HEY-305, step 2 of 3).

`merge-holds/person.test.ts` replays #2603 as it stood at 23:28 on 2026-12-22. `auto-arm-person-hold.test.ts` runs the workflow's own step against the same table of cases as `person-hold.ts`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/person-hold.test.ts src/ticket-mode/merge-holds/person.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/packaging/auto-arm-person-hold.test.ts plugins/github/pull-record.test.ts
```
