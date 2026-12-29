The held-plan tests save the board's queue only where they ask for it, never by the store's timer, so no save lands in a folder that the end of a test has removed. The program is not changed. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/held-plans/held-plans.test.ts
```
