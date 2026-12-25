A CI job GitHub never gave a machine (ended, no step ran, annotated "not acquired by Runner") is run again by the board after 5, 15, 30 and then every 60 minutes, at most 8 times, failed jobs only, for a pull request a run holds or the board follows and for the newest scheduled run of each workflow. Until then no worker is told of it as red, it is never counted as passed, and `pr` and `follow_pr` say what it waits for. After the last try it is listed under needs you.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/workflow-runs/ci-run.test.ts src/ticket-mode/unacquired-jobs/unacquired.test.ts src/ticket-mode/unacquired-jobs/board.test.ts src/ticket-mode/followed-pulls/unacquired.test.ts src/ticket-mode/scheduled-runs/unacquired.test.ts src/ticket-mode/scheduled-runs/sweep.test.ts src/ticket-mode/pool/waiting/pool-wait-pulls.test.ts src/ticket-mode/pull-routes/pull-route.test.ts src/mcp/pull-tools.test.ts
```
