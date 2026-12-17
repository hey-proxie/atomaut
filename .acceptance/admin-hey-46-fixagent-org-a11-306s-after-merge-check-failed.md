The workers' Bash hook refuses a `sleep` of 10 seconds or more in one command line with a read of CI or of the pull request's state (HEY-46), the form of each CI wait found getting past the A11-306 rules in the agents host's worker transcripts, and the worker brief says so. A short retry, a pause with no read, a finished run's log and a `gh pr view` of other fields are allowed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ci-wait.test.ts src/ticket-mode/worker-files.test.ts src/install/house-notes.test.ts src/packaging/org-health.test.ts
```

Mutation: in `ciWaitRefusal`, drop `?? pauseBeforeRead(commands)` and every HEY-46 test of `ci-wait.test.ts` that expects a refusal fails; set `PAUSE_BEFORE_READ_SECONDS` to 0 and its POSITIVE CONTROL fails.

Consumer-declaration: none -- no host file key or contract changes.
