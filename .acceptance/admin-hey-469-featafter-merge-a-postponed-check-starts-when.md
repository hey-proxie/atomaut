# A postponed After-merge check starts on its event, or when the operator asks (HEY-469, step 2)

An open `agent` check that waits for its `dueAt` can be made due by `check_now`, and a `read-again` may name a pull request to merge or a release to hold it; `check_in` lists the postponed checks.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/check-now.test.ts src/ticket-mode/after-merge/wait-event.test.ts src/ticket-mode/after-merge/route.test.ts src/ticket-mode/pool/checks/pool-check-wait-event.test.ts src/mcp/check-in/postponed-checks.test.ts src/mcp/tickets/check-now-tool.test.ts src/ticket-mode/board-route-hooks/hook-check-now-route.test.ts
```
