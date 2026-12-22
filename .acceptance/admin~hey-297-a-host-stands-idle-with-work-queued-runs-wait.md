Step 1 of 3 of HEY-297. A path under the root `docs/`, a `.md` file or a test file no longer holds one run behind another; a source file shared with a run at work still does. `start_anyway {key, reason, confirm}` records the reason in the ticket's Decisions, starts the waiting run, and the run keeps its plan.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/overlap-shared-docs.test.ts src/ticket-mode/board-view/merges-without-harm.test.ts src/ticket-mode/start-anyway-route.test.ts src/ticket-mode/server.test.ts src/ticket-mode/pool-decision-keeps-plan.test.ts src/ticket-mode/decisions-change.test.ts src/mcp/start-anyway-tool.test.ts src/mcp/server.test.ts
```

Consumer-declaration: none -- no host file key or plugin contract changes.
