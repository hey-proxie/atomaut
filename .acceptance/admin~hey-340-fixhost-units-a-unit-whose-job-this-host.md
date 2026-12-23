A unit whose job this host cannot do leaves no failure behind (HEY-340). The board drops the "stays failed" item of a unit the auto-update removed, `doctor` says in one row why an asked-for event tunnel is off, and `chairman:watch` says once that a source the project lacks is not applicable, gives up a release message after 20 failed tries or 24 hours, and exits 1 when an incident or release source could not be read.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/host-units/unit-removal.test.ts src/host-units/unit-asks.test.ts src/install/doctor-event-tunnel.test.ts src/messaging/watch-exit.test.ts src/messaging/core.test.ts src/ticket-mode/failure-alerts/removed-units.test.ts src/ticket-mode/failure-alerts/sweep.test.ts
pnpm run typecheck
```
