A login with the monitoring tunnel's key that asks for anything but the exact word `release` or `hold`, or for nothing, is refused with status 1 and a message that names the key's purpose, and the tunnel's running session is not ended. The exact word `release` ends the recorded session. An update replaces an installed release script that is not this release's, by a new file, and gives none to a host that has none.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/monitoring/release-tunnel.e2e.test.ts src/monitoring/refresh.test.ts src/monitoring/install.test.ts src/host-units/unit-node.test.ts
```
