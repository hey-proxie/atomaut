# HEY-705, step 2 of 2: an archived repository says so, and asks for nobody when nothing waits on it

After a refused push the board asks whether the repository is archived (`readArchiveState`, code host contract 5.23). Its hold then says "archived", its `repo-held` item is left out while no open pull request and no unended run waits on it, and its tickets are not moved to another board.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-holds/push-access.test.ts src/ticket-mode/repo-holds/away-moves.test.ts src/ticket-mode/repo-holds/holds.test.ts src/mcp/attention/repository-held.test.ts plugins/github/repository/archive-state.test.ts
```
