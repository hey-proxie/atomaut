Respond to review answers a partial run whose pull request is open and not a draft although its ticket reads Completed, the round survives its start while the pull request is open, and a state set with `set_state` is read again.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/partial-pulls/respond-on-open-partial.test.ts src/ticket-mode/board-view/run-statuses-and-offers.test.ts src/ticket-mode/queue/queue-review-rounds.test.ts src/ticket-mode/pool-settle/pool-settled-drop.test.ts src/ticket-mode/board-routes/tracker-write-moved.test.ts
```
