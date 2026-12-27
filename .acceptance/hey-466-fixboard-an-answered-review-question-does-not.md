A reviewer's "needs a decision" that was answered raises no second Needs-you item before a new review asks; with no re-review it returns after 15 minutes and says so.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/rereviews/pool-answered-question.test.ts src/ticket-mode/decisions/answered-question.test.ts src/ticket-mode/auto-answers/review-answer.test.ts src/ticket-mode/pool/rereviews/pool-decision-rereview.test.ts src/ticket-mode/pool/decisions/pool-decision-verdict.test.ts
```
