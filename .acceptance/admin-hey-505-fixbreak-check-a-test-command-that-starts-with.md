`break-check` runs a `pnpm` command in its copies from the person's corepack cache, ends after one run when the command cannot run, and no test run takes a suite slot of the host (HEY-505). The sandboxed pnpm case is skipped where no bubblewrap sandbox can be made.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/break-check/isolation.test.ts src/break-check/trials.test.ts src/break-check/table.test.ts src/break-check/break-check-failing-command.e2e.test.ts src/break-check/break-check-pnpm.e2e.test.ts src/break-check/break-check-pnpm-home.e2e.test.ts src/break-check/break-check-host-slots.e2e.test.ts src/ticket-mode/brief-text/break-check-rule.test.ts src/test-host/test-host.test.ts src/packaging/suite-slots/suite-slot-hold.test.ts src/packaging/suite-slots/suite-slot-release.e2e.test.ts
```
