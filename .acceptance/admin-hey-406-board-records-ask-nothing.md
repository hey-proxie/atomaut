# HEY-406: the board's own record of an arm asks nothing of the worker

`arm` writes a line into the ticket's Decisions, and the next sweep read it as a person's decision: it queued a round and held the pull request out of the merge queue it had just entered. The board now keeps the text of each entry it writes for the record alone (`arm`, `disarm`, `config` set, `start-anyway`) on the run, and every comparison of the ticket's text leaves those entries out. A person's entry still counts, whatever it begins with.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/decision-rounds/board-records-ask-nothing.test.ts src/ticket-mode/decisions/board-records.test.ts src/ticket-mode/decision-rounds/settled-by-approval.test.ts src/ticket-mode/pool/pool-answer.test.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/settings-view/settings-key-route.test.ts src/ticket-mode/decisions/start-anyway-route.test.ts src/ticket-mode/pool/pool-after-merge-move.test.ts src/ticket-mode/queue-store/history.test.ts
```
