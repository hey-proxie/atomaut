Step 2 of 3 of HEY-297. A reservation covers only the files its holder has waited on. A run whose whole overlap is one file of pull requests in review starts. `start_anyway` honours `who`, and every `atomaut mcp` tool refuses an argument it does not know.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-view/small-review-overlap.test.ts src/mcp/start-anyway-tool.test.ts src/mcp/protocol.test.ts src/mcp/server.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/start-anyway-route.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/overlap-reserve.test.ts
```

Consumer-declaration: none -- no host file key or plugin contract changes.
