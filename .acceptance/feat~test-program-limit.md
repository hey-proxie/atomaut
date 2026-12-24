Two guards keep the tests from getting heavier again. The product does not change.

- Lint refuses a test file that imports a `child_process` starter, or that makes a git repository with `git init` or `git clone` through a function with `git` in its name. Another wrapper is not seen.
- GitHub's `suite` counts the programs that each test file's own node processes start, and fails a file over 50, or over its number in a list that only shrinks. What a shell script or another program starts is not counted, and neither is what a child without the run's `NODE_OPTIONS` starts.

Acceptance:
```bash
set -euo pipefail
npx eslint src scripts plugins ui package.json eslint.config.ts
ATOMAUT_SPAWN_LIMIT=1 A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/test-spawn-limit.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts src/packaging/blocking-calls-ratchet.test.ts src/packaging/moved-entries.test.ts src/private-tmp.test.ts src/offline-fetch.test.ts
```
