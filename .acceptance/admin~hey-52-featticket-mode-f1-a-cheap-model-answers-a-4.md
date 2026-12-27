Step 4 of 4 of HEY-52. The auto-answer replay puts runs' own questions and reviewers' `needs a decision` through the live gates that read the question, scores the two kinds apart, and each switch is on by default only when its own kind meets the bar. The two gates on the run's state at that moment (the run has finished, no stand-off) are not replayed. A past run question whose escalation item was not stored is never put to the model, and the session's answers now keep that item. The replay of 69 past questions answered none of 6 tried, so both switches stay off.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/decisions/auto-answer-replay.test.ts src/ticket-mode/auto-answers/past-cases.test.ts src/ticket-mode/auto-answers/review-answer.test.ts src/ticket-mode/session-asks/session-answers.test.ts
```
