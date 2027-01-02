# The figures per skill on Grafana (HEY-678, step 4)

"How work flows" ends with a row that says what each skill costs a ticket session, read by the board once an hour from the transcripts on its host.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/skill-cost/weekly/week.test.ts src/ticket-mode/skill-cost/command.test.ts src/ticket-mode/board-figures/flow-figures.test.ts src/ticket-mode/board-figures/flow-reads.test.ts src/monitoring/how-work-flows.test.ts src/lib/thread-answer.test.ts
```
