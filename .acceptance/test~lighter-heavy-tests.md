Four test files that waited or repeated work no case is about are quicker: the healthy schedules of the trace, the quick looks, the Telegram plugin and the check-in tool. Every case and what it proves is kept. The one change to the product is an optional `lookTiming` for the board's quick looks, whose own timing stays 300 ms and 1 s.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/herdr-events plugins/telegram/index.test.ts src/mcp/check-in/check-in-tool.test.ts src/trace/freshness-healthy-schedules.test.ts
```
