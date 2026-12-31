A reviewer's `needs a decision` is put to the answering model under rules of its own, which ask it to judge the evidence. A run's own question keeps its prompt word for word. The replay uses each kind's own prompt, and the script that collects past questions runs again and is typechecked.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/auto-answers/review-prompt.test.ts src/ticket-mode/auto-answers/ask-before-note.test.ts src/ticket-mode/decisions/auto-answer-replay.test.ts src/ticket-mode/decisions/auto-answer/prompt.test.ts src/ticket-mode/pool-settle/pool-auto-answer.test.ts src/ticket-mode/auto-answers/past-review-cases.test.ts src/ticket-mode/auto-answers/collect-auto-answers.e2e.test.ts
```
