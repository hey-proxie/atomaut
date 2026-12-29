# HEY-553 step 2 of 2: only repeated spikes are held, and the wait and Grafana name the service

A past peak of a service is held only while its spike lasts, or after two spikes within 60 minutes. A service whose `memory.stat` cannot be read gives no figure. A wait for memory names the services and figures, and the board sends `atomaut_memory_services_bytes` for the panel **Booked memory**.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/host-pressure/sample.test.ts src/ticket-mode/host-pressure/services.test.ts src/ticket-mode/board-figures/budget-figures.test.ts src/ticket-mode/jobserver/service.test.ts src/monitoring/what-holds-us-back.test.ts src/mcp/logs/host-lines.test.ts
```
