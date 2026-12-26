Step 2 of 4 of HEY-52. With `tickets.autoAnswerReviews` on, a reviewer's `needs a decision` that recommends accepting a departure from a plan decision is answered by a cheap model before it becomes a Needs-you card: the reviewer's Reading 2 is written into the ticket's Decisions as an automatic entry and the head is reviewed again. A person can overrule it, and automatic and person answers are counted apart.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/auto-answers/review-answer.test.ts src/ticket-mode/auto-answers/verdict.test.ts src/ticket-mode/auto-answers/entry.test.ts src/ticket-mode/run-history/interventions.test.ts src/ticket-mode/settings/settings.test.ts src/ticket-mode/decisions/auto-answer.test.ts src/ticket-mode/server/queue-run-actions.test.ts plugins/atomic-reviewer/prompt.test.ts
```
