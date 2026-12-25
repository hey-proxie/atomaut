The reviewer look a boot or a herdr restart owes survives a board restart (HEY-382). `restarts.json` keeps it, written with the restart, until the look ends; an instance that reads only its own start and finds it owed makes the look as that boot or herdr restart. A look that herdr gave no listing to, or one ended by a stopping board, stays owed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-resume/pool-resume-owed-reviewers.test.ts src/ticket-mode/pool-resume/pool-resume-reviewers.test.ts src/ticket-mode/pool-resume/pool-resume-owed.test.ts src/ticket-mode/reviewer-after-restart/restart-reviewers.test.ts
```

Mutation: in `src/ticket-mode/pool-resume/owed-look.ts` make `resumed` always `undefined`, and the "herdr restart took" test fails: no reviewer is started.
