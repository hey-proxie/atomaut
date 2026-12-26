Every command has a description in the one table, `atomaut --help` prints them, and the checks that read the table as text still find each program.

Acceptance:

```bash
set -euo pipefail
node src/bin.ts --help | grep -q "ticket:review  .*Start the reviewer for one pull request now"
if git grep -nE '^// command:' -- src plugins scripts; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/started-programs/bin-commands.test.ts src/packaging/slow-core/choose.test.ts src/packaging/check-changed/check-changed-declarations.test.ts src/agents/worker-state.test.ts
```
