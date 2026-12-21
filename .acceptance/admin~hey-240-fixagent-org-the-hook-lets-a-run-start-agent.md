HEY-240: the hook now refuses a run that starts `ticket:pair` (`atomaut` or `agent-org`, by name or path, behind a wrapper, from `bin.ts` or `pair-command.ts`), for a worker and for a verifier. `agent-org mcp` and `A=b atomaut mcp` are refused too, through the same pattern.

On the base, the new pairing cases and the two new mcp cases fail.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/hook-pair-command.test.ts src/ticket-mode/hook-mcp.test.ts src/ticket-mode/hook-page-address-route.test.ts src/ticket-mode/hook-board-key-verifier.test.ts src/ticket-mode/hook-ui-served-read.test.ts
```
