On Linux `check:changed` runs the tests with the spawn limit on, as CI's suite does. On any other platform it does not, since the listed numbers were counted on Linux. The two test files whose number depended on what a machine has installed no longer do: one gives its `doctor` children the system's PATH, and a HOME and browsers folder with nothing installed, the other's one case on the real machine is in an `*.e2e.test.ts`.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 ATOMAUT_SPAWN_LIMIT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-selection.test.ts src/packaging/board-document-chrome-resolver.test.ts src/packaging/board-document-chrome-resolver.e2e.test.ts src/install/migration/migrate-host.test.ts
```
