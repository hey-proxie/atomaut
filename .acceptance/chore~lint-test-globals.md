The lint package lets a test swap a global for a stand-in, and the 13 ignores in tests that said so are gone.

Acceptance:

```bash
set -euo pipefail
pnpm install --frozen-lockfile
! git grep -n 'eslint-disable.*no-global-object-property-assignment' -- '*.test.ts' '*.test.tsx'
pnpm exec eslint src/messaging/config.test.ts src/routes/engineer-escalation.test.ts src/mcp/check-in/check-in-tool.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```
