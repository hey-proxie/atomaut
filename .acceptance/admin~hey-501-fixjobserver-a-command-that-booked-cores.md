A break check's copies are held to the cores break-check booked and told their share, checks yield a busy core first, and `atomaut budget` names a lease its quota holds back (HEY-501). The two host test files need systemd's user manager and at least 8 CPUs, so they are not in this block.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/break-check/share.test.ts src/break-check/limited-run.test.ts src/break-check/scope-name.test.ts src/break-check/break-check-command.e2e.test.ts src/break-check/break-check-share.e2e.test.ts src/ticket-mode/jobserver/lease-parts.test.ts src/ticket-mode/jobserver/run-cores.test.ts src/ticket-mode/jobserver/yielding.test.ts src/ticket-mode/jobserver/budget-cpu-quota.test.ts src/ticket-mode/jobserver/held-back.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/host-pressure/scope-use.test.ts src/ticket-mode/host-pressure/sample.test.ts
```
