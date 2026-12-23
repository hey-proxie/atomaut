The A11-449 test in `src/ticket-mode/request-thread-load.test.ts` starts its late writer from the `herdr` stand-in, so it does not wait for a `systemctl` call that macOS never makes.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/request-thread-load.test.ts
```
