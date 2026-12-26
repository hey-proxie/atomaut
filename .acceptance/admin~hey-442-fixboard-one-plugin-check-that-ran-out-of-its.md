A plugin check that does not finish in its time is `level=info` the first time: the plugin reads "Not read yet" and is checked again a minute later. The second time in a row it is the error, and the line says so. A check that finishes with a fault, or throws, is an error at once. The host reads and the plugin checks share one rule of misses in a row (`src/lib/text/misses-in-a-row.ts`) (HEY-442).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/lib/text/misses-in-a-row.test.ts src/ticket-mode/plugin-settings/late-checks.test.ts src/ticket-mode/plugin-settings/plugins-api.test.ts src/plugins/health-read.test.ts src/ticket-mode/run-environment/host-alerts.test.ts
```
