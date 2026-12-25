# HEY-404: a parked run's pull request is held out of the merge queue

While a ticket's run waits on a session ask, or has stopped for a person, its open pull requests are held (`hold:board`). The hold ends after the answer, when the run pushes or ends with a result. `"holdsMerge": false` on the ask says it does not concern the pull request.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/pool-ask-hold.test.ts src/ticket-mode/merge-holds/ask.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/ticket-mode/merge-holds/review.test.ts src/ticket-mode/pool-reviewers/held-review-checks.test.ts src/ticket-mode/pull-routes/pull-arm-route.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/ticket-source/outcome.test.ts src/ticket-mode/decisions/escalation.test.ts src/ticket-mode/pool/waiting/pool-wait-pulls.test.ts src/ticket-mode/pool/pool-session-wait.test.ts
```
