# HEY-708: a source's text cannot open or close a block of the answerer's prompt

The tags the answerer's prompt is laid out in (`source`, `question`) are made inert inside the question and inside each source's text, so a pull request's description cannot add a block labelled as the reviewer's verdict. A file in the ticket's folder whose name could open a block parks the question, and a quote of a person's decision is still barred when it has the inert form.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/decisions/auto-answer/prompt.test.ts src/ticket-mode/auto-answers/review-prompt.test.ts src/ticket-mode/decisions/auto-answer/sources.test.ts src/ticket-mode/auto-answers/never.test.ts
```
