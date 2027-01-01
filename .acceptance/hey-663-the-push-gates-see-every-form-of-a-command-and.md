# HEY-663: env -S is read by env's rules, and an accepted departure cites the reviewer's verdict

The ticket hook's shell reader now splits the value of `env -S` by `env`'s rules, and an automatic answer to a reviewer is accepted only when it cites the reviewer's verdict.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-reading/git-commands.test.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts src/ticket-mode/auto-answers/ask-before-note.test.ts src/ticket-mode/decisions/auto-answer-replay.test.ts
```
