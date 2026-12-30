Two tests that make a board, `link-reread.test.ts` and those over `board-fixture.ts`, save what the queue still has to save before their folder is removed. A change of readings alone is saved by a timer up to 2 seconds later, and that save made the folder again after the test had removed it, which failed the whole run. Each of the two has a test that finds no save due once a test's folder is gone, and that fails without the change. Only tests change.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server/link-reread.test.ts src/ticket-mode/server/queue-run-actions.test.ts src/ticket-mode/server/late-save/board-fixture.test.ts
```
