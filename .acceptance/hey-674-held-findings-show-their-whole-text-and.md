# Held findings show their whole text, and several become one ticket in one call (HEY-674)

`filings` gives each held finding whole, `file_ticket` and `add_decision` take `findings`, and `check_in` counts what is held.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/into-ticket src/mcp/check-in/held-findings.test.ts src/mcp/filing/filing-tools.test.ts src/mcp/tickets/tracker-tools.test.ts src/mcp/action-tools.test.ts
```
