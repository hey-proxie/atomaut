# HEY-176

The Plugins page names a messaging plugin's setting keys (`settingKeys`, and a secret field's `sets`) at the place the host reads them: `tickets.messaging.<name>` on a ticket-only host, `messaging.<name>` on a project host.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/plugins/health.test.ts src/plugins/view-messaging-key.test.ts src/plugins/schema.test.ts
```
