The host units', the host kernel's and the host configuration's long files are split into modules under 500 lines, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint src/host-units src/host-kernel src/host-config src/project-config
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/ src/host-kernel src/host-config
```
