A merged partial `ready-pr` run continues. The sweep (`refreshTracker`) reads `steps <N>-<M> remain` as step N-1 finished and queues step N itself (`remainingRangeOf`, `rangeCounting` in `board-view/plan-steps.ts`). A person's Queue continues any merged partial run the sweep left, through one classifier, `continuationOf` in `queue/queue-next-step.ts`: the tracker's Completed, unread merged bodies and a declaration with no countable step no longer refuse it (the last is queued with `continues`, which the brief shows as `## What already merged`). `Closes` merges, canceled or duplicate tickets, repeating passes and parked runs are refused with a sentence. Retry, Respond and the MCP `close` name Queue (`queueToContinue`).

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/plan-steps.test.ts src/ticket-mode/queue/queue-partial-continue.test.ts src/ticket-mode/queue/queue-rechoose.test.ts src/mcp/action-tools.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool.test.ts -t "HEY-225"
```

Mutation: make `remainingRangeOf` return null and the sweep test (`steps 3-5 remain`) leaves the run finished; make `continuationOf` return null for a Completed tracker and the Queue (a) case answers `finished`.

Consumer-declaration: none -- no host file key or contract changes; `continues` is a new optional field of the queue record.
