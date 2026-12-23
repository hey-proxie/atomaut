The atomic reviewer's port, the code-host fake and the plugin command's tests are split into modules under 500 lines, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint plugins src/plugins
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/ plugins/atomic-reviewer/ plugins/telegram/ plugins/github/
```
