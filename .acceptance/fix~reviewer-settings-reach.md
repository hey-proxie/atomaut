The host file's `tickets.providers.reviewer.fallbackEngine` and `fallbackModel` reach the reviewer plugin, and no plugin's declared setting is accepted from the host file and then dropped.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/providers/providers.test.ts
```
