One thread, the request thread, runs the plugins' checks, so a late check is counted once: after a plugin action the checks run once, and the banner of a saved secret comes from the same count as the plugin's card.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/request-threads/plugin-changes.test.ts src/ticket-mode/plugin-settings/plugins-api.test.ts src/ticket-mode/board-server/secret-route.test.ts
```
