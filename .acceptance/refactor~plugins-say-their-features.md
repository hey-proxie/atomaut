The types of the Linear tracker, the GitHub Issues tracker, the GitHub code host, the atomic reviewer and the three stand-ins say which optional features each one has. 595 non-null marks (`!`) that this makes needless are gone. The program is meant to behave as before.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/plugins/fakes/code-host.test.ts src/plugins/fakes/reviewer.test.ts plugins/atomic-reviewer/reviewer-dialog.test.ts src/ticket-mode/workflow-startups/sweep.test.ts src/ticket-mode/pull-routes/pull-arm-route.test.ts
```
