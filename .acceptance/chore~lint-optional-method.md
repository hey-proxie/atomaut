The lint accepts an optional method that answers `null`, and the three ignores the old rule needed on the plugin contracts are gone.

Acceptance:

```bash
set -euo pipefail
pnpm install --frozen-lockfile
if grep -nE 'eslint-disable.*(peekReviewState|a published contract: a reviewer plugin|a host may lack the method)' src/plugins/contracts/code-host.types.ts src/plugins/contracts/reviewer.types.ts; then exit 1; fi
pnpm exec eslint src/plugins/contracts/code-host.types.ts src/plugins/contracts/reviewer.types.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```
