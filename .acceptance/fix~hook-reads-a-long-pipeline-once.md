The hook's reader (`readCommand`) gathers what is piped to a command only when a command before it held a phrase that could be a script. So a pipeline of 20,000 commands with no such phrase is judged well within the tests' 10 seconds, and every verdict is as before. After a phrase in an earlier statement, a long pipeline is still gathered for each of its commands, as before.

`readDispatchedLabJobs` reads a process listing of up to 64 MB, where it took 1 MB before.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx eslint src/ticket-mode/shell-reading src/ticket-mode/stop-hooks/hook-mentions.test.ts src/work-gate/lab-job-orders.ts src/packaging/org-health/org-health-queued-lab-jobs.e2e.test.ts
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/stop-hooks/hook-mentions.test.ts src/ticket-mode/shell-reading/git-commands.test.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/shell-reading/board-file-writes.test.ts src/packaging/org-health/org-health-queued-lab-jobs.test.ts src/packaging/org-health/org-health-queued-lab-jobs.e2e.test.ts
```
