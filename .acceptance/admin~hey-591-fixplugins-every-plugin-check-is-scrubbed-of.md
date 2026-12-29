Every plugin check's words pass one place (`checkTargets` in `src/plugins/health-read.ts`) that cuts out the secrets the enabled plugins have stored, read where they are stored before the checks start and after they end. Why a plugin did not load is cut the same way, on the Plugins page, in doctor and at the board's start.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/stored-secrets.test.ts src/plugins/health-read.test.ts src/plugins/active.test.ts src/ticket-mode/plugin-settings/plugins-api-redaction.test.ts src/ticket-mode/plugin-settings/plugins-api.test.ts src/ticket-mode/request-threads/plugin-changes.test.ts src/plugins/messaging-state.test.ts src/ticket-mode/board-server/serve-ticket-only-config.e2e.test.ts
```

Mutation: make `cutOut` in `src/plugins/stored-secrets.ts` return the sentence unchanged, and the `HEY-591` tests of `plugins-api-redaction.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
