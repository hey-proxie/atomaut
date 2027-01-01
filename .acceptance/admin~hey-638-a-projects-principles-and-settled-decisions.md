A repository with `.atomaut/` on its default branch now has its guidance in the planning, building and review briefs, bounded and with the order it ranks in. A repository without it gets the same briefs as before (step 1 of 3 of HEY-638).

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/guidance/guidance.test.ts src/ticket-mode/guidance/guidance-briefs.test.ts src/ticket-mode/guidance/guidance-read.e2e.test.ts src/ticket-mode/guidance/git-source.e2e.test.ts plugins/atomic-reviewer/port/start-prompt.test.ts
node_modules/.bin/eslint src/ticket-mode/guidance plugins/atomic-reviewer
```
