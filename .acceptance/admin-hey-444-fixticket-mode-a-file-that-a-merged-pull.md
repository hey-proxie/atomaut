A path a plan names that a merged pull request moved, split or removed no longer holds two tickets apart by its old name (HEY-444). The board reads the move from its clone's default branch (`src/ticket-mode/moved-paths/`), compares a renamed path by its new name, drops one with no new name, plans that run again before its worker starts, and says so on the card. The tests use the file list of announcement-emulator #343.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/moved-paths/overlap.test.ts src/ticket-mode/moved-paths/refresh.test.ts src/ticket-mode/moved-paths/read.test.ts src/ticket-mode/moved-paths/read.e2e.test.ts src/ticket-mode/board-view/moved-paths.test.ts
```

Consumer-declaration: none -- no existing host file changes meaning and no setting is added.
