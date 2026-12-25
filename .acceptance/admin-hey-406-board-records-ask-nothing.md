# HEY-406: the board's own record of an arm asks nothing of the worker

`arm` writes a line into the ticket's Decisions, and the next sweep read it as a person's decision: it queued a round and held the pull request out of the merge queue it had just entered. The board now keeps the text of each entry it writes for the record alone (`arm`, `disarm`, `config` set, `start-anyway`) on the run, and these entries start no round, re-plan nothing, prompt no worker or reviewer, hold back no settled round and do not end a Grill; the lines that differ, as a worker or a planner is shown them, leave them out too. The board's page, and its refusal to save over text edited meanwhile, still see the whole text. A person's entry still counts, whatever it begins with.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/decision-rounds/board-records-ask-nothing.test.ts src/ticket-mode/decisions/board-records.test.ts src/ticket-mode/decision-rounds/settled-by-approval.test.ts src/ticket-mode/pool/pool-answer.test.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/settings-view/settings-key-route.test.ts src/ticket-mode/decisions/start-anyway-route.test.ts src/ticket-mode/pool/pool-after-merge-move.test.ts src/ticket-mode/queue-store/history.test.ts src/ticket-mode/pool/sweep-preflight-and-start-waits.test.ts src/ticket-mode/pool/plan-stamps-and-replans.test.ts
```
