`move_ticket` takes any open ticket of another board's repository: with no run, queued, or finished (parked), for the repository the call names, the one its run's repository moved to, or the one its text names (HEY-318, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-holds/move-route.test.ts src/ticket-mode/repo-holds/move-record.test.ts src/ticket-mode/repo-holds/moved-signals.test.ts src/mcp/move-tool.test.ts
```
