Step 3 of 3 of HEY-610. The board holds a review's scope to 6 GB with no swap, plus what each lease held in it allows. A command that outgrows that is stopped, `budget run` says so, and the review carries on.

`review-cap.host.e2e.test.ts` needs real systemd scopes, which a reviewer's sandbox cannot start: CI's `host-tests` job runs it.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/review-cap/review-cap.test.ts src/ticket-mode/review-cap/review-stop.test.ts src/ticket-mode/review-cap/caps-handed.test.ts src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/reviewer-gate/reviewer-invocation.test.ts plugins/atomic-reviewer/prompt.test.ts
```
