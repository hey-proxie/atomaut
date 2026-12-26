Workers' findings bound for another board are grouped by defect and sent once, after every run is read. The owning board also counts an open ticket whose title is only like a sent finding's, and keeps the finding there as a comment.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/elsewhere.test.ts src/ticket-mode/board-routes/tracker-write-route.test.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/board-filing/detector-moved.test.ts src/ticket-mode/board-filing/other-board.test.ts plugins/github-issues/source.test.ts
```
