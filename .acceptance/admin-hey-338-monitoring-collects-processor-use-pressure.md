# HEY-338: what holds us back, read from Grafana

Vector also collects processor time, pressure, drive activity and temperature. The board sends its slot, run and queue figures to `tickets.monitoring.metrics` once a minute. A second dashboard, "What holds us back", shows both.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/board-figures/figures.test.ts src/ticket-mode/board-figures/publish.test.ts src/monitoring/what-holds-us-back.test.ts src/ticket-mode/host-pressure/admission.test.ts
```
