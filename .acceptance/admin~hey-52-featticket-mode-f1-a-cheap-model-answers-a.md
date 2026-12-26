Step 1 of 4 of HEY-52. An automatic answer never touches the escalation list or anything on the never list, is written into the ticket's Decisions under `## Decisions (automatic answer, <date>)`, and is not read as a person's word.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/auto-answers/never.test.ts src/ticket-mode/auto-answers/entry.test.ts src/ticket-mode/decisions/auto-answer.test.ts src/ticket-mode/decisions/auto-answer-replay.test.ts src/ticket-mode/pool-settle/pool-auto-answer.test.ts src/ticket-mode/pool-checks/pool-checks-rerun.test.ts src/ticket-mode/pool/standoff/pool-standoff-rebase.test.ts plugins/atomic-reviewer/prompt.test.ts src/plugins/boundary.test.ts
```
