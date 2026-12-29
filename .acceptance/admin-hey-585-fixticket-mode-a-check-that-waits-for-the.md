The board no longer judges a check hung while its own `hold:board` is on the pull request (HEY-585). While it holds one, by `merge-holds.json` or the merge queue's three-removals record, no check of it is stopped, rerun or briefed. Each place that takes the label off an open pull request records when, in `tickets/merge-hold-ends.json`, and a check's run time then counts from the later of its start and that end. a11ign/a11ign #5843's job, which waits for the label, was stopped this way.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/overrun/overrun-hold.test.ts src/ticket-mode/overrun/overrun-pool.test.ts src/ticket-mode/overrun/overrun-progress.test.ts src/ticket-mode/merge-holds/ends.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/ticket-mode/pool-merge-queue/pool-merge-queue.test.ts src/ticket-mode/pull-routes/pull-arm-route.test.ts src/ticket-mode/pull-routes/pull-hold-route.test.ts
```

Mutation: in `src/ticket-mode/overrun/answer-overrun.ts` make `boardHoldOf` never answer `held: true`, and the "held the whole time" test fails.
