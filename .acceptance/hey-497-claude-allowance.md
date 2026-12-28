`check_in`, `board_status` and Grafana say how much of Claude's 5-hour and weekly allowance is used and when each resets, read from the status line of the board's own runs (HEY-497, step 3 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/claude-limits src/mcp/logs/host-lines.test.ts src/ticket-mode/board-figures src/ticket-mode/board-routes/host-route.test.ts src/ticket-mode/review-limits/limit-words.test.ts src/ticket-mode/worker-files/settings-and-flags.test.ts src/monitoring/how-work-flows.test.ts
```
