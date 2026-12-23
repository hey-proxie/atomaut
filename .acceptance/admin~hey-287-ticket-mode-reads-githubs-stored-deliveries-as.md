On a host whose file declares `events.source: "webhook"`, a delivery about a pull request now also reads and answers the feedback of the finished runs with an open pull request in that repository, and of no other (HEY-287, step 2 of 4). The watches take turns, so a delivery that arrives during one is not lost. Stacked runs are left to the timed watch.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/change-hints/ src/ticket-mode/pool-cancelled-gate.test.ts src/ticket-mode/overrun/overrun-pool.test.ts
```

Mutation: in `pool-watch.ts`, replace `takeTurn(ctx, scope, ...)` with a `joinRunning` over one map and "a hint during a full watch is not lost" in `feedback.test.ts` fails; make `runsComparedWith` return `asked` and the two-repository case fails.

Consumer-declaration: none -- no host file key or contract changes.
