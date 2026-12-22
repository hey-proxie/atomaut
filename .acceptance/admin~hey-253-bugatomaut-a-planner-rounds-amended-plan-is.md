A plan amended by a round-cap or stand-off planner is checked and stamped against the ticket text that planner read, kept in `plannerRead`, apart from the worker's `briefedAgainst` (HEY-253). A person's answer to such a round moves the planner's read, and the deciding agent's brief names the two other plan sections it may change.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/pool-planner-round-plan.test.ts src/ticket-mode/pool-answer.test.ts src/ticket-mode/standoff-brief.test.ts src/ticket-mode/pool-planner-round-decisions.test.ts src/ticket-mode/pool-standoff-planner.test.ts src/ticket-mode/pool-cap.test.ts src/ticket-mode/pool-after-merge-move.test.ts
node --import ./src/test-host-setup.ts --test --test-name-pattern="A11-167" src/ticket-mode/server.test.ts
```

`pool-standoff-deciding.test.ts` is not in the block: it needs a token the acceptance job does not have. CI runs it.

Mutation: pass `member.briefedAgainst` in place of `read` in `attachFiles`, and the stand-off and cap planner cases fail.
