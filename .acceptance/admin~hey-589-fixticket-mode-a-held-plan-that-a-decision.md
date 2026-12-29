`retry` on a run whose plan the board held attaches that plan when a new Decision accepts it, and otherwise queues a planner that amends it (`src/ticket-mode/held-plans/`). The retry route and the MCP tool say which path was taken.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/held-plans/held-plans.test.ts src/ticket-mode/held-plans/retry-route.test.ts src/mcp/action-tools.test.ts
```

Mutation: in `held-plans.ts`, make `heldPlanOf` return null, and the "attached after a Decision and retry" test in `held-plans.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
