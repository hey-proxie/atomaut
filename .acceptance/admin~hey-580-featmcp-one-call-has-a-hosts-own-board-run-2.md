`atomaut mcp` offers `check_here`, which starts and reads a check on its host's board; `check_in` shows the results; and a run's brief says to ask for a check on another host as that call (step 2 of 2).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/mcp/check-here/check-here-tool.test.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/decisions/escalation.test.ts src/mcp/server.test.ts
```
