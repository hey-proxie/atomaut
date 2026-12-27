`work:tick` is not a command, nothing imports what only it used, and what it shared with the gate, `wake` and the liaison's seat still behaves as it did.

Acceptance:

```bash
set -euo pipefail
! grep -q '"work:tick"' src/commands.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/ticket-port/ticket-port.test.ts src/packaging/host-project/no-project-names.e2e.test.ts src/packaging/host-units/unit-identity-declarations.test.ts src/sessions/pane-dialog-read.test.ts \
  src/packaging/wake-spawn/wake-seat-start.test.ts src/packaging/seat-orders/persistent-seat-running.test.ts \
  src/packaging/wake/wake-unreadable-rows.test.ts src/packaging/wake/handoff-queue.test.ts src/packaging/bootstrap-copies/bootstrap-copies-match-toolchain.test.ts
```
