The hook's shell reader hands on the whole command `env -S` runs, so `env -S git push` and `env -S gh pr create` meet the push and pull request gates. Another program's `-S` after `env` hides nothing (HEY-645).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/shell-reading/git-commands.test.ts src/ticket-mode/shell-reading/board-file-writes.test.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts
```
