The lint takes `recommended` alone where it took `recommended`, `recommended-extended` and `typescript`, and `lint:types` runs `recommended-type-checked`, so six more rules that read types are on. Both runs report nothing.

Acceptance:

```bash
set -euo pipefail
pnpm install --frozen-lockfile
if grep -nE 'recommended-extended|configs\.typescript|FUNCTION_NAMES' eslint.config.ts eslint.types.config.ts; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts src/ticket-mode/merge-holds src/ticket-mode/fleet-boxes plugins/telegram src/install/onboard src/messaging/providers src/prune-worktrees
pnpm run lint
pnpm run lint:types
```
