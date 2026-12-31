The hook's refusals of `atomaut mcp`, `atomaut ticket:pair` and managing the host's services judge the words each command runs, not its text. A wrapper, a quoted script or a launcher's options no longer hide them, and a search that only names one is let through (HEY-608).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts src/ticket-mode/command-hooks/hook-pair-command.test.ts src/ticket-mode/command-hooks/hook-host-services.test.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/remedies-say-pnpm.test.ts
```
