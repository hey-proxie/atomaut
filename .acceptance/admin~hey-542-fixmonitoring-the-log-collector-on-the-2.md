Grafana shows each log collector's memory beside its limit and its swap, a rule fires above 85% of the limit, and `atomaut update` delivers the alert rules to the store, restarting only Grafana. `collector-memory.test.ts` holds the rule and the panel, `refresh-alert-rules.test.ts` and `install.test.ts` the delivery (the upkeep step itself is held by `unit-node.test.ts`, which needs history and so runs in CI's suite). What Grafana raises is in `collector-memory.host.test.ts` (CI's host-tests group `alerts`, or by hand with `ATOMAUT_HOST_TESTS=1` and Docker), and what Vector sends in `vector.host.test.ts` (group `shipping`).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/collector-memory.test.ts src/monitoring/alert-rules/refresh-alert-rules.test.ts src/monitoring/install.test.ts
```

Consumer-declaration: none -- the monitoring stack is the tool's own; no consumer imports what changed.
