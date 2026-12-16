A change to a ticket's Decisions is answered before the runs already queued: the round takes the next free slot, so its pull requests cannot merge while it waits behind them. A retried Decisions round and a round already waiting to answer feedback or a Respond take the same place.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-decisions-priority.test.ts src/ticket-mode/pool-decisions-change.test.ts
```

Mutation: append the round at the end in `decisionsRound` and "a Decisions round takes the next free slot" fails; hold a Decisions round until its blockers are read and the same test fails; let a planner's round move and both "a queued planner's round keeps its place" tests fail; let `awaitsDecisionsPlace` return false and both "a round already waiting" tests fail.

Consumer-declaration: none -- no host-file key, command or contract changes; only the order queued runs start in.
