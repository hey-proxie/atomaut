The work gate, claims, traces, call ledger, decisions, MCP tools, messaging and install code: long functions are split into named steps, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint src/work-gate src/claims src/trace src/gh-ledger src/decision-run src/mcp src/messaging src/install
pnpm exec tsc --noEmit -p .
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/work-gate src/claims src/trace src/decision-run src/messaging src/packaging/project-vocabulary.test.ts src/remedies-say-pnpm.test.ts
```
