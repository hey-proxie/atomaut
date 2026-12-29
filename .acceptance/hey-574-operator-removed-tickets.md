The operator run does not offer a ticket a person took off the board until a person queues it again, or one with an open blocker. The removal (key, time, who) is kept on the queue and read back after a restart.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/removals/removals.test.ts src/ticket-mode/operator/sweep.test.ts src/ticket-mode/server/queue-run-actions.test.ts src/ticket-mode/server/queue-requests.test.ts src/ticket-mode/queue-view/queue-view.test.ts src/ticket-mode/repo-holds/move-route.test.ts src/ticket-mode/pool-settle/pool-settled-drop.test.ts src/mcp/action-tools.test.ts
```

Mutation: drop `removals` from the fields `queueAsRead` keeps (`src/ticket-mode/queue-store/queue.ts`), and the restart test in `removals.test.ts` fails.
