A planner's round (round cap or stand-off) no longer moves the record of the ticket text the run's worker was briefed with, and a running planner's round is not told of a ticket change. A Decisions change that lands before or during it is answered by the worker round after it, whose brief opens with the new lines, which leaves the Stop hook its mark and takes a Decisions round's place (HEY-195).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-planner-round-decisions.test.ts src/ticket-mode/pool-decisions-change.test.ts
```

Consumer-declaration: none -- no host file, setting or contract changes meaning.
