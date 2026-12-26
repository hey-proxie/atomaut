The modules of `src/mcp` are in folders by subject, each with its tests, and `attention`'s queue items are in `attention/queue`. `server.ts` stays where it is, since a hook knows it by its path. No tool changes its name or what it does, and no test title is gone or new.

Acceptance:
```bash
set -euo pipefail
for d in src/mcp src/mcp/*/ src/mcp/attention/queue; do [ "$(ls -p "$d" | grep -v / | grep -vc '\.types\.ts$')" -le 20 ]; done
test -f src/mcp/server.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/server.test.ts src/mcp/read-tools.test.ts src/mcp/pull-requests/arm-tool.test.ts src/mcp/pull-requests/pull-tools.test.ts src/mcp/logs/errors.test.ts src/mcp/tickets/ticket-text.test.ts src/mcp/needs-attention.test.ts src/packaging/acceptance-commands/declaration-headers.test.ts
```
