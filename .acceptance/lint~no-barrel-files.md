`unicorn/no-barrel-files` leaves `lint-rules-to-adopt.json`, and the tree has no report of it. Four files stay as they are and are named in `ENTRY_POINTS` in `eslint.config.ts`, because code outside `src/` imports from them. Nothing is meant to behave differently.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/ticket-mode/pr-state-machine/pr-state-machine.test.ts src/review/review-trust.test.ts src/plugins/boundary.test.ts src/packaging/row-state/row-mode-cycle.test.ts src/host-kernel.test.ts
```
