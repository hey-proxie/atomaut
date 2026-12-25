Codex's limits are said early (HEY-397, step 2 of 2). `check_in`, `board_status` and `doctor` say both windows, their resets, the age of the reading, and when the last 12 hours' pace runs a window out before its reset. An old, missing or unreadable reading is said as not known. It also fixes step 1: the reviewer block's `fallbackEngine` and `fallbackModel` now reach the plugin.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/review-limits src/ticket-mode/providers/providers.test.ts plugins/atomic-reviewer/checks.test.ts plugins/atomic-reviewer/engine plugins/atomic-reviewer/port/engine-start.test.ts src/mcp/host-lines.test.ts src/ticket-mode/board-routes/host-route.test.ts
```
