No file needs a lint exception to say why a block is empty, and an empty block without a reason is still refused.

Acceptance:

```bash
set -euo pipefail
if git grep -nF 'gives its reason (no-empty)' -- '*.ts' '*.tsx'; then exit 1; fi
pnpm exec eslint src/accounts src/agent-tool-update src/decisions src/herdr-agents
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```
