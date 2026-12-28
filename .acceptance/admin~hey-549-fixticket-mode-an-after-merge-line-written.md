An After-merge line is read wherever a ticket writes it: under an `After merge` heading of any level, or as a bullet or paragraph that begins `After merge:`. Fenced, quoted and indented code is not read, the same line written twice is one, and the board's first pass lists nothing for a run that finished more than a day before it (HEY-549).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/brief-text/done-when.test.ts src/ticket-mode/after-merge/plan-section.test.ts src/ticket-mode/after-merge/body-part.test.ts src/ticket-mode/queue/queue-next-steps.test.ts src/ticket-mode/pool/terminals/talk-and-after-merge.test.ts src/ticket-mode/worker-files/outcome-and-wait-rules.test.ts src/install/host/house-notes.test.ts
```
