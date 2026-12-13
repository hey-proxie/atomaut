HEY-5, step 2 of 2: a person's session can start a pull request's reviewer through `agent-org mcp`, and replace a stuck one. `review` posts to the board's `POST /api/pulls/review`; the pool starts its reviewer as a sweep does, under the hold that keeps a sweep and a person from starting one each. With `restart: true` it retires the reviewer the pull request has, clears the `url@head` memory that stops another start, and starts again. It needs `confirm: true`, and no ticket run reaches the tool or the route.

The block runs typecheck and lint, then the tests this change adds or edits. `src/ticket-mode/pull-review-route.test.ts` drives the route over a real pool with a fake reviewer: a restart clears the old head's key from the written memory and starts one reviewer, and a refused retire clears nothing.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pull-review-route.test.ts src/mcp/pull-tools.test.ts src/mcp/server.test.ts src/ticket-mode/hook-pull-routes.test.ts src/ticket-mode/hook-mcp.test.ts src/mcp/board-client.test.ts src/mcp/doctor-tool.test.ts plugins/atomic-reviewer/reviewer-dialog.test.ts
```

`src/ticket-mode/server.test.ts` (the board's route reaching the pool) is not in this block; CI's suite runs it.
