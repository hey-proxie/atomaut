A decision alone does not re-plan a run that has merged a plan step (HEY-248, step 3 of 3). When the ticket's description differs from the stamped one only in its `Decisions` sections (`withoutDecisions`, `ticket-decisions.ts`), a run with a merged step keeps its plan: no stale mark, and its next step starts on it. A decision starting with `Re-plan` (`asksForReplan`, `decisions-change.ts`), a change outside the Decisions, and a run with no merged step still re-plan. Remove then Queue keeps the merged steps through the `removed` run-log event.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-decision-keeps-plan.test.ts src/ticket-mode/queue/queue-removed-steps.test.ts src/ticket-mode/ticket-decisions.test.ts
```

Mutation: make `descriptionStale` in `pool-ticket-text.ts` ignore `merged`, and the first test of `pool-decision-keeps-plan.test.ts` fails; make `planRemoved` in `queue-entries-and-outcomes.ts` return `{}`, and the second test of `queue-removed-steps.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
