A round on an open pull request takes the next free place before every new ticket, urgent ones included (HEY-679, step 1 of 4). With every place taken, one such round starts above the limit when the processors and memory allow it; no new ticket starts until the board is back under its limit. A due short run or a talk session ahead of the rounds keeps its turn.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/start-order/above-limit.test.ts src/ticket-mode/start-order/order.test.ts src/ticket-mode/start-order/open-pull-rounds.test.ts src/ticket-mode/board-view/pull-reviews/open-pull-rounds.test.ts src/ticket-mode/short-run-turn/fill.test.ts src/ticket-mode/pool/decisions/pool-decisions-priority.test.ts
```

Mutation: in `src/ticket-mode/queue-store/queue/starts.ts`, make `isExtraPlaceTaken` answer false, and "a second does not" in `above-limit.test.ts` fails.
