# The budget and Grafana show what each lease booked and what it uses (HEY-560, step 2 of 2)

`atomaut budget` prints a line for each lease that is not parked, with what it booked and what its scope holds, or `use not seen`; `--json`, `GET /api/budget` and the `budget` tool carry the same. The board sends `atomaut_memory_lease_used_bytes{name}` and `atomaut_memory_waits`, and the panel Booked and used memory draws booked beside used.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/lease-memory.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/jobserver/budget-command-booked.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/desk-suites-resumed.test.ts src/ticket-mode/board-figures/budget-figures.test.ts src/mcp/host-tools/budget-tool.test.ts src/monitoring/what-holds-us-back.test.ts
```
