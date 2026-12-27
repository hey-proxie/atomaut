The checkout, roster, review-trust host, removal-log and branch-inventory types need no lint exception for `null` beside `undefined`.

Acceptance:

```bash
set -euo pipefail
if git grep -n 'ts-no-null-and-undefined' -- src/acceptance-commands/suite-and-checkout-commands src/host-units/persistent-seat-notes.types.ts src/worktree/worktree-removal.types.ts src/worktree/worktree-removal-log.types.ts src/worktree/branch-inventory.types.ts; then exit 1; fi
pnpm exec eslint src/worktree src/review/review-trust.ts src/host-units/persistent-seat-notes.ts src/acceptance-commands/suite-and-checkout-commands
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/worktree/worktree-removal.test.ts src/review/review-trust.test.ts src/packaging/branch-inventory.test.ts src/packaging/acceptance/acceptance-primary-checkout.test.ts src/packaging/prune-worktrees/removal-claims-and-log.test.ts
```
