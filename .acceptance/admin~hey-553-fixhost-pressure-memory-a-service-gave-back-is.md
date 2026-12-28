# HEY-553 step 1 of 2: a reviewer's pane is in its scope before its agent starts

A reviewer's pane was scoped only by the minute's sweep, so what its agent started in the first seconds (a repository-wide lint, 5 to 8 GB) was charged to `atomaut-herdr.service`, and the board held that for ten minutes. The pane is now scoped between `workspace create` and `agent start`, by the board's reviewers and by `ticket:review`'s.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/run-scope/cap-pane.test.ts src/ticket-mode/reviewer-gate/reviewer-start-async.test.ts src/ticket-mode/memory-folder/board-runs.test.ts plugins/atomic-reviewer/port/reviewer-scope.test.ts
```
