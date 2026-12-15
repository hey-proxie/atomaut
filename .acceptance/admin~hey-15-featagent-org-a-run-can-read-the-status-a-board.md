HEY-15: `agent-org ticket:card <KEY>` prints the status and the line the board shows on a ticket's card, read from the queue file. A verifier run's brief names it, and the run is given the board's host file.

The command draws a card with the page's own note builder, moved to `board-view/card-note.ts`. The list the page is sent now carries `mergeNote`, so a run nothing merges reads Needs you on the Runs page as the board means it to (`captures/runs-needs-you-merge-note.png`).

The block runs typecheck and lint, then the command's own tests (each status and line, the same words as the page's model, nothing written), the hook's (the command is let through, the key file and the action routes are not), the brief's, the verifier run's environment, the list the page is sent, and two readers of the moved note builder.

On the base there is no `ticket:card`, so its tests do not load, and the brief, environment and merge-note assertions fail. The hook tests pass there too: the hook is not changed.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/ticket-mode/card-command.test.ts src/ticket-mode/hook-card-read.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/pool-check-runs.test.ts src/ticket-mode/queue-view.test.ts src/ticket-mode/stack-wait.test.ts src/ticket-mode/fault-injection/stuck-runs.test.ts
```
