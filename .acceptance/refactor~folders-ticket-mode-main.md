Files of `src/ticket-mode` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. Files that something loads or starts by path stay: `paperwork-command.ts` and `local-review-command.ts` (the command table), `request-thread.ts` (started by `server.ts`), and `capture-command.ts` (its path is how a checkout is recognised, of other versions too). The workflow that repeats the request-thread tests names the new paths, and the recorded spawns of tests have their keys renamed. No count changes. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/check-evidence/card-command.test.ts src/ticket-mode/check-evidence/checks-command.test.ts src/ticket-mode/check-evidence/page-reports-command.test.ts src/ticket-mode/check-evidence/plant-failure-command.test.ts src/ticket-mode/check-evidence/run-log-command.test.ts src/ticket-mode/check-evidence/ui-served-command.test.ts src/ticket-mode/instance-health/health-route.test.ts src/ticket-mode/pull-reading/pull-now-command.test.ts src/ticket-mode/remote-access/pair-command.test.ts src/ticket-mode/remote-access/remote-info-command.test.ts
```
