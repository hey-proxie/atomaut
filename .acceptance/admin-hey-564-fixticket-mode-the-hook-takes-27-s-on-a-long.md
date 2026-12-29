The ticket-mode hook builds each handed-on script only when it is read (HEY-564). Before, every read of a long `env -a eval` run first built the text of every runner in it. The verdicts do not change.

The tests count word reads and reader callbacks, and compare the CPU of the board-file judgement at two lengths.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/shell-reading/git-commands.test.ts src/ticket-mode/shell-reading/board-file-writes.test.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts
```
