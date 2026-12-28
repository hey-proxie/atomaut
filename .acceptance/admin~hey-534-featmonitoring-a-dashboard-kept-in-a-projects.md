# HEY-534: a listed dashboard file reaches Grafana by itself

`tickets.monitoring.dashboardFiles` names single dashboard files by repository, path and branch. The store host's update installs them with the files of the `grafana/` folders of `dashboards`. A file that cannot be fetched or is not a dashboard keeps the installed copy and is an item of the Health lane.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/project-dashboards/refresh-dashboards.test.ts src/ticket-mode/dashboard-files/dashboard-files.test.ts src/ticket-mode/settings/monitoring-settings.test.ts src/mcp/attention/lanes.test.ts plugins/github/rows/reports/readouts-rows.test.ts src/plugins/fakes/reports/code-host-readouts.test.ts
```
