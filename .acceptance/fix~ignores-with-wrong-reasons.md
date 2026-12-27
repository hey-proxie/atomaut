33 lint ignores whose written reason did not hold are gone, and the code follows the rule instead.

Acceptance:

```bash
set -euo pipefail
pnpm exec eslint src/row-claim src/readings plugins/github/rows/reports
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/packaging/row-claim/row-claim-runner-rule.test.ts src/readings/serve-by-run.test.ts plugins/github/rows/reports
```
