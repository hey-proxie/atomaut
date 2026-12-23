`plugins/` and `src/plugins/`: long functions are split into named steps, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint plugins src/plugins
pnpm exec tsc --noEmit -p .
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/github src/plugins src/packaging/project-vocabulary.test.ts src/remedies-say-pnpm.test.ts
```
