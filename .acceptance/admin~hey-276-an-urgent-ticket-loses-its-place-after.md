The next free slot goes to the highest-priority queued run that can start, then to rounds, runs the board stopped at work and next steps, then to the longest wait, and a run counts one level higher for each full 24 hours it waits. An urgent run keeps its planner's slot while its plan and blockers are read, so it goes on to step 1. `board_status` says each queued run's place and why (HEY-276).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/start-order/order.test.ts src/ticket-mode/start-order/kept-slot.test.ts src/mcp/start-place.test.ts src/mcp/board-holds.test.ts src/ticket-mode/queue.test.ts src/ticket-mode/stack-wait.test.ts src/ticket-mode/queue/start-reads.test.ts src/ticket-mode/pool-decisions-priority.test.ts src/ticket-mode/pool-resume.test.ts
```

Mutation: in `src/ticket-mode/queue.ts`'s `walkStarts`, make `kept` an empty set, and "HEY-276: an urgent run goes from its planning to step 1 in the same slot, though its reads end later and another run could start" fails.
