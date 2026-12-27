The version comparison, the dist-tag read, the created-tickets record and five test fixtures need no lint exception for `null` beside `undefined`.

Acceptance:

```bash
set -euo pipefail
if git grep -n 'ts-no-null-and-undefined' -- src/dora/promotion-waits.types.ts src/lib/test-runs/runner-comparison.types.ts src/ticket-mode/hook/tool-verdicts.types.ts src/ticket-mode/body-checks/body-rerun.types.ts src/ticket-mode/clone-install/refresh.types.ts src/ticket-mode/dead-blockers/sweep.types.ts src/packaging/door src/packaging/fixtures/cross-repository-red-world.types.ts src/packaging/gh-identity; then exit 1; fi
pnpm exec eslint src/lib/test-runs/runner-comparison.ts src/lib/versions/tool-version-agreement-program.ts src/dora/promotion-waits.ts src/ticket-mode/hook.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/tool-version/tool-version-agreement.test.ts src/ticket-mode/hook/filing.test.ts src/ticket-mode/dead-blockers/sweep.test.ts src/ticket-mode/clone-install/refresh.test.ts src/packaging/cross-repository-red/cross-repository-red-refusal.test.ts
```
