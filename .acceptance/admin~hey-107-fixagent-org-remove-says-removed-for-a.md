HEY-107: Remove takes only a queued run, and says why when it is given another. The pool refuses a finished run (naming Dismiss) and a starting or running one (naming Stop) before it changes anything, the `remove` route answers 409 with that sentence, and the MCP `remove` says "removed" only when the board's answer no longer holds the run. A new MCP `dismiss` (`confirm: true`) takes a finished run off the board as the card's Dismiss does, and `needs_attention` names it for a finished Needs-you run.

- A key with no run on the board stays a no-op in the pool; the MCP tool refuses it before posting.
- A board that still answers 200 over a run it left there is refused by the tool in its own words, never reported as removed or dismissed.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-remove-refusal.test.ts src/mcp/action-tools.test.ts src/mcp/needs-attention.test.ts src/mcp/server.test.ts
```

Mutation: make the pool's `remove` skip its phase check, and the three pool-remove-refusal cases for a finished run, a running run and the route's 409 fail; make `takenOff` say done without reading the board's answer, and the two "board that answers 200 over a run it left there" cases fail.
