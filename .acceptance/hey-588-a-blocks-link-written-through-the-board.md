A `blocks` link written or removed by the board's `link` and `unlink` tools is known to the board at once (HEY-588): the route tells the pool, which marks the blocked run's stored blockers out of date, reads them again (with the blockers' branch heads on a removal, or where they were never read), and wakes the pool. A read that was out while the link was written is made once more. A failed read is answered in the tool's text, with status 200.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server/link-reread.test.ts src/mcp/tickets/tracker-tools.test.ts src/ticket-mode/board-routes/tracker-write-route.test.ts
```

Mutation: in `src/ticket-mode/board-routes/tracker-write-route.ts` make `unreadAfter` never call `linkWritten`, and the "link of a new blocker" and "read fails" tests fail.
