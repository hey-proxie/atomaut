The board keeps its state in a SQLite database, `tickets/board.db` (HEY-274, step 2 of 3, ADR 0024). A change writes the rows of what changed. The first start moves `queue.json` in, in one transaction that is committed only when what it reads back is equal, and keeps the old file as `queue.v1.json`. `queue.json` stays as a small file for the programs that read it by path. The CI jobs of a ticket become a total once nothing reads them, and `atomaut ticket:queue-export` writes the whole queue back for an older release.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-store src/ticket-mode/ci-spend src/ticket-mode/board-thread.test.ts src/ticket-mode/worktree-hold.test.ts src/ticket-mode/card-command.test.ts src/ticket-mode/capture-command.test.ts src/ticket-mode/board-view/wait-state.test.ts
```

Mutation: make `#writeRows` in `src/ticket-mode/queue-store/database.ts` put every row, changed or not, and `files.test.ts` fails: a save makes JSON of every run (SQLite itself skips the disk write of a row that says the same). Make `outsideText` in `outside-file.ts` keep whole `entries`, and `size.test.ts` fails.

Consumer-declaration: `queue.json` no longer holds the whole queue. Its readers in this repository are listed in `queue-store/outside-file.ts` (those that stay on the small file) and use `queue-store/read.ts` (those that need more). A program outside the repository that reads more than those fields has to run `atomaut ticket:card`, or ask the board.
