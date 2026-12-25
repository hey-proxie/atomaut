A detector item (`stalled`, `ticketless-pull`, `workflow-not-starting`) about a repository the board holds for a transfer is sent to the board that owns the repository, or held with a `filing-held` signal that names it, and is never filed on this board's tracker. The ticketless hand-off files and queues nothing for such a repository's pull requests.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/detector-moved.test.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/repo-holds/owning-board.test.ts src/ticket-mode/ticketless-pulls/hand-off-sweep.test.ts
```

Mutation: make `fileMovedItem` in `src/ticket-mode/board-filing/moved.ts` return false, and the `detector-moved.test.ts` cases that expect a send or a hold fail.

Consumer-declaration: none -- no host file key or contract changes.
