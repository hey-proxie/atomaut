Findings held by the daily cap drain by themselves, by severity and then age, until none is left; duplicates join the ticket that already says them, finished steps are dropped with a reason, a released request waits its turn for the ticket writer, and `needs_attention` says once when a backlog builds up.

What proves it, in `src/ticket-mode/board-filing/`: `drain-order.test.ts` and `sweep-drain.test.ts` (the order, runs that left the queue, a duplicate merged, a released request waiting for the writer, the escalation rule), `same-defect.test.ts` (the threshold on 51 real titles), `happened-step.test.ts` (a step is dropped only on proof), `route.test.ts` (several ids, all or nothing); and in `src/mcp/`: `attention/findings-backlog.test.ts` and `read-tools.test.ts` (the item raised, cleared and visible with 85 groups), `filing-tools.test.ts` (ids).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing src/mcp/attention src/mcp/filing-tools.test.ts src/mcp/read-tools.test.ts src/mcp/needs-attention.test.ts src/ticket-mode/brief-scope.test.ts
```

Mutation: make `inDrainOrder` return its input unchanged, and the "under a cap of 2 a mixed backlog drains by severity" test fails on its first assertion.

Consumer-declaration: none -- two optional fields of a run's own file and one optional argument of two tools; no host file key or plugin contract changes.
