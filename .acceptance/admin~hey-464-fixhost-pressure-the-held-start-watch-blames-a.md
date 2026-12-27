The held-start watch reads the processes of every run, frozen ones included, so a run thawed during a hold is blamed only for what it did during the hold. A frozen run's command is still never named or stopped (HEY-464).

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/host-pressure/read-notice.test.ts
```
