A worker's finding names the repository it is about, and the board files it here, sends it to the board whose connection lists that repository, or holds it (HEY-318, step 1 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/other-board.test.ts src/ticket-mode/repo-holds/repository-owner.test.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/board-filing/found.test.ts src/ticket-mode/brief-scope.test.ts
```
