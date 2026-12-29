Between two runs of the tests, a `break-check` that another run waits for gives up its suite slot and parks its lease, takes both again and goes on where it was (HEY-575, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/give-way.test.ts src/break-check/run-clock.test.ts src/break-check/held-cores.test.ts src/break-check/break-check-gives-way.e2e.test.ts src/break-check/break-check-gives-way-board.e2e.test.ts src/ticket-mode/brief-text/break-check-rule.test.ts src/ticket-mode/jobserver/parking.test.ts
```

Mutation: in `src/break-check/in-copies.ts` pass `runnerIn(...)` on without `gate.around`, and `break-check-gives-way.e2e.test.ts` fails.
