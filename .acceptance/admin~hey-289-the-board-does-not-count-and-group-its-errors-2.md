Step 3 of HEY-289, the last: the optional monitoring stack's firing alerts are items of the board (`failure-repeats`), the board's failure lines carry a stable code, its call counts go to the store, and `atomaut errors` lists failed units and repeated errors.

`failure-alerts/sweep.test.ts` runs in CI's test job and not in the block below, since its imports reach a token. It runs the alerts source against a stand-in Grafana: the seven alerts of the replay are seven items, one item per failure while it fires and none after, and with no `tickets.monitoring` there is no request and no signal. `replay.host.test.ts` does the same against a real throwaway store (`ATOMAUT_HOST_TESTS=1`, Docker), so it is skipped here.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/error-line.test.ts src/mcp/errors.test.ts src/monitoring/viewer-token.test.ts src/monitoring/install.test.ts src/ticket-mode/monitoring-settings.test.ts src/ticket-mode/failed-retry.test.ts src/ticket-mode/pool.test.ts src/ticket-mode/hook-board-log-routes.test.ts
```

Mutation: drop the `groupBy` in `failure-alerts/grafana.ts` and the two-rules test lists two items; drop the `monitoring === null` path in `sweep.ts` and the no-setting test fails.

Consumer-declaration: host.json gains the optional `tickets.monitoring`; absent, nothing changes.
