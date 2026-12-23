Every unit atomaut ships that restarts has a restart limit or says why it is endless, the event tunnel is not shipped where the exposure is `local` and exits 2 for a setting no retry can mend, and a unit that stays failed is an alert (HEY-296, step 3 of 4).

History: full

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/restart-limits.test.ts src/event-tunnel.test.ts src/host-units/unit-asks.test.ts src/install/service.test.ts src/install/update.test.ts src/host-units/long-running-restart.test.ts
```

Mutation: drop a `StartLimitBurst=20` line from a unit template, or `exposureRefusal` from `templateRefusals`, and a test above fails.
