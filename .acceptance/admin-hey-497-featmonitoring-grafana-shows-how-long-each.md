The store host's update and installer take the `grafana/*.json` dashboards of the repositories `tickets.monitoring.dashboards` names, refuse bad or doubled ones, and replace atomaut's own when the release holds others (HEY-497, step 1 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/project-dashboards/refresh-dashboards.test.ts src/monitoring/refresh.test.ts src/monitoring/install.test.ts src/host-units/unit-node.test.ts src/ticket-mode/settings/monitoring-settings.test.ts
```
