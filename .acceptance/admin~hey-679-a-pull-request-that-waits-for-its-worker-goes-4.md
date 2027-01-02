`check_in` names each pull request the board holds, with how long and what it waits for, and one held over 30 minutes stands at the very top (HEY-679, step 4 of 4).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/mcp/check-in/held-pulls.test.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/pull-routes/held-route.test.ts
```

Mutation: in `src/mcp/check-in/check-in-text.ts`, drop `longHeldPart(said.record.heldPulls)` from `checkInText`, and "a pull request held over 30 minutes stands at the top" in `check-in-tool.test.ts` fails.
