A new-ticket request that failed and whose retry then filed its ticket reads Done, with the ticket, in the notification panel and in the queue read `board_status` uses, also after the retry is cleared. The label is found however its group is written (mended by HEY-579, now tested on the answer's shape).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/mended-request.test.ts src/mcp/attention/failed-requests.test.ts plugins/linear/tickets/run-filing.test.ts
pnpm --dir ui exec rstest run --config rstest.config.ts src/notifications
```
