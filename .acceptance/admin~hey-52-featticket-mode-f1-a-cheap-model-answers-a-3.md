Step 3 of 4 of HEY-52. `check_in` lists the automatic answers of both kinds since the last check-in, each with how sure the model was, its sources and the way a person overrules it. The board keeps them 30 days in `tickets/auto-answers.json`, so an answer whose run has left the board is still listed, once.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/auto-answers/record.test.ts src/mcp/check-in/check-in-auto-answers.test.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/board-routes/run-changes-route.test.ts src/ticket-mode/decisions/start-anyway-route.test.ts src/ticket-mode/auto-answers/person-decision.test.ts
```
