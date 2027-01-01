`atomaut update` brings all of the store's `grafana/provisioning/` up to date (alert rules, data sources, dashboard providers, new folders), not only the alert rules, and a test refuses a `compose.yaml` that reads a host path nothing delivers.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/alert-rules/refresh-alert-rules.test.ts src/host-units/unit-install/unit-node.test.ts src/monitoring/store-settings/compose-sources.test.ts
```
