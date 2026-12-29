A scheduled run that GitHub gave no machine is watched until its workflow's next scheduled run gets one, and only two in a row need a person. The board's tries are counted for each job, and the item of a run that got no machine goes once the run's newest attempt is queued, running or passed.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/scheduled-runs/unacquired.test.ts src/ticket-mode/unacquired-jobs/unacquired.test.ts src/ticket-mode/unacquired-jobs/board.test.ts src/ticket-mode/unacquired-jobs/signals.test.ts src/ticket-mode/followed-pulls/unacquired.test.ts src/mcp/attention/lanes.test.ts plugins/github/workflow-runs/workflow-runs.test.ts
```
