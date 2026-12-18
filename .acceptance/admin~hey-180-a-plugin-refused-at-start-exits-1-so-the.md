A plugin refusal that a restart cannot mend exits 2, so launchd and systemd stop restarting `ticket:serve` and `ticket:ui` every 10 s (HEY-180). A refusal is final only when the error `create` throws carries `final: true` (ADR 0022); `startExitCode` answers 2 for a final `PluginActivationRefusal` and 1 for any other. The Linear plugin marks a missing Keychain item (security status 44), a key file that is missing, forbidden or a directory, an empty key and a key setting of the wrong shape. A locked Keychain and every other failure stay exit 1.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/start-exit.test.ts src/plugins/final-refusal.test.ts src/plugins/loader.test.ts src/plugins/active.test.ts plugins/linear/key.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```

Mutation: make `startExitCode` ignore `final`, and the HEY-180 test of `start-exit.test.ts` fails on its first assertion.

Consumer-declaration: none -- no host file key changes. The `final: true` marker on what `create` throws is optional, and a plugin that never sets it reads as before.
