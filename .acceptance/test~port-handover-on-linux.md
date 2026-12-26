The test that restarts the event receiver under load runs on Linux only, where systemd hands the port over. The other three tests of that file run on every system, as before.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/event-receiver-restart.e2e.test.ts
```
