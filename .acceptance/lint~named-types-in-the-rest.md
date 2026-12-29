`@typescript-eslint/no-explicit-any` is on for the whole repository, with no exception, so no `any` is written in it. One that comes from a library's own types, such as `JSON.parse`, is not seen by the rule. A thrown value is read through `thrownFields`. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
! grep -q no-explicit-any lint-rules-to-adopt.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/work-gate.test.ts src/work-gate/pr-orders.test.ts src/ticket-mode/reviewer-gate/verdict-orders.test.ts src/packaging/dora/dora-report.test.ts src/packaging/dora/dora-superseded-version.test.ts
```
