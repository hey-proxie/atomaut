Two guards keep the tests from getting heavier again. Lint refuses a test file that starts a program or makes a git repository itself. GitHub's `suite` counts the programs each test file starts and fails a file over 50, or over its number in a list that only shrinks. The product does not change.

Acceptance:
```bash
set -euo pipefail
npx eslint src scripts plugins ui package.json eslint.config.ts
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/test-spawn-limit.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts src/packaging/blocking-calls-ratchet.test.ts src/packaging/moved-entries.test.ts src/private-tmp.test.ts src/offline-fetch.test.ts
```
