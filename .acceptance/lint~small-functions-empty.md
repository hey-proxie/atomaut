`eslint-suppressions.json` is `{}`: no lint report is recorded as allowed. The code host contract is 5.0: `readPullFeedback`, `workflowRunsOf`, `redRunOfHead`, `fileAtTextOf` and `closeIncident` take their later arguments as one object, and a code host plugin of 4.x is refused. The board does what it did.

Acceptance:
```bash
set -euo pipefail
test "$(jq length eslint-suppressions.json)" = 0
node scripts/lint.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/plugins src/ticket-mode/server
```
