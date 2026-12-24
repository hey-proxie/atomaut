A person's request reaches the ticket writer's instruction exactly as written, when the run files its own ticket and when the board files it. `$$`, `$&` and `$'` in it are not replacement patterns, and `{dir}` in it is not a placeholder. The planner's and the publisher's instructions are filled in the same way. A placeholder the instruction uses and the board does not fill stays as it is, as before.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/run-filing/file.test.ts
npm run typecheck
npm run lint
```
