`atomaut ticket:plant-failure` plants one systemd user unit that exits 1 the first time and that systemd restarts to finish successfully, and waits up to 60 s for the board's errors read to list it. A successful run that has not come 10 s later is cleaned up by the command, which exits 1. A Linux board lists `plant-failing-unit` in `CHECK_RUNNERS`, and the verifier's brief names the command. (HEY-412)

The tests use a fake machine and a fake errors read, and one runs the unit's script with `/bin/sh`; no unit is started.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/plant-failure-command.test.ts src/ticket-mode/plant-failure-command.e2e.test.ts src/ticket-mode/after-merge/capability.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/pool/pool-check-windows.test.ts
```
