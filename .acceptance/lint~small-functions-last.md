The code this pull request splits is in files under 500 lines and short functions of at most three parameters, with no change in what the board does. `eslint-suppressions.json` holds 25 reports in 19 files, down from 4,476, and no `max-lines` report among them. The pull request names the 25. The last 141 tests that #2717 left out are back.

Acceptance:
```bash
set -euo pipefail
node scripts/lint.ts
npx tsc --noEmit -p .
test "$(jq '[.[][].count] | add' eslint-suppressions.json)" = 25
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue src/ticket-mode/pool-base-merge src/ticket-mode/worker-files src/packaging/wake src/plugins/conformance
```
