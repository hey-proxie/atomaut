Fourteen rules leave `lint-rules-to-adopt.json`, and the tree has no report of them. A module named in `WORKS_WHEN_LOADED` that is imported after another one is a lint error. The tools that choose the tests of a change follow a file URL with or without `./` before its path. Nothing else is meant to behave differently.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/ticket-mode/pool-settle/plan-attach-loads-first.test.ts src/packaging/check-changed/check-changed-declarations.test.ts src/packaging/check-changed/check-changed-selection.test.ts src/row-claim.test.ts src/monitoring/own-journal/own-journal.test.ts
```
