A project can name kinds of finding in `tickets.filing.gather` (repository plus a title or description pattern) that the board holds for a rule and never files by itself (HEY-609). `filings`, `check_in` and `needs_attention` count them apart, and a finding older than `tickets.filing.staleDays` (default 2) says its age in its ticket.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/gathered.test.ts src/ticket-mode/board-filing/finding-age.test.ts src/ticket-mode/board-filing/other-board.test.ts src/mcp/filing/filing-tools.test.ts src/mcp/check-in/check-in-tool.test.ts src/mcp/needs-attention-gathered.test.ts src/mcp/attention src/ticket-mode/settings/settings.test.ts src/ticket-mode/settings/settings-field-refusals.test.ts src/ticket-mode/config-schema/config-schema.test.ts
```
