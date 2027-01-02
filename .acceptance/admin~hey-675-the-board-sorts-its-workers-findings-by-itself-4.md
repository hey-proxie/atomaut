# HEY-675, step 4 of 4: triage is seen in check_in and in Grafana

`check_in` says when triage last ran, what it filed, closed and left for the owner, and Grafana's "How work flows" has the same figures.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/triage/board/seen/seen.test.ts src/ticket-mode/triage/board/act.test.ts src/ticket-mode/triage/board/sweep.test.ts src/ticket-mode/triage/board/setting.test.ts src/ticket-mode/triage/run.test.ts src/mcp/check-in/held-findings.test.ts src/mcp/check-in/check-in-tool.test.ts src/monitoring/how-work-flows.test.ts src/ticket-mode/server/route-table-triage.test.ts src/ticket-mode/board-filing/route.test.ts src/ticket-mode/queue-store/triage-runs.test.ts
```
