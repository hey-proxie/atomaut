The drained kernel reboot uses the host's own unit names, holds the board's starts and waits for ticket-mode runs before it reboots.

History: full

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/host-kernel.test.ts src/install/reboot-hold.test.ts src/install/ticket-drain.test.ts src/ticket-mode/reboot-hold.test.ts
```
