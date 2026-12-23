Step 2 of 3 of HEY-278. The board stops a check of a finished run's pull request that has run for more than 10 minutes and more than three times the median of its last successful runs, says so on the run's card, and reruns it once. If it runs too long again at that head, the pull request's worker is asked, and there is no third attempt. The code host contract is 4.17: `PullFeedback.running`, `readUsualDurations` and `cancelRuns`, all optional.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/overrun
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/cancel-runs.test.ts plugins/github/usual-durations.test.ts plugins/github/pull-feedback.test.ts
```

Mutation: in `src/ticket-mode/overrun/overrun-step.ts`, make `endedStep` answer "rerun" where it answers "round", and "a check that hangs twice is stopped twice and rerun once, …" fails. In `src/ticket-mode/pool-cancelled-gate.ts`, drop `!isStoppedForOverrun`, and "an approved, armed pull request whose gate the board cancelled gets no rerun of that gate, …" fails.

Consumer-declaration: none -- no host file key changes; the contract's additions are optional, and a plugin of 4.16 works as before.
