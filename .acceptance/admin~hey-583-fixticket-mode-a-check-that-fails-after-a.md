A check that fails after the board has answered its head is handled as a new failure. A cancelled run does not hide a failure, and no failure is rerun while a newer run of its workflow is going. The first file replays the incident of a11ign/screenreader-worker #272 through the GitHub plugin and `answerChecks`.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-checks/pool-checks-same-head.test.ts src/ticket-mode/pr-state-machine/pr-state-machine.test.ts src/ticket-mode/overrun/overrun-step.test.ts src/ticket-mode/overrun/overrun-pool.test.ts plugins/github/pulls/pull-feedback.test.ts
```
