# HEY-138: tickets for a moved repository are routed or refused, and can be moved in one call

A board that holds a clone because its repository moved no longer files that repository's tickets itself. `file_ticket` with `repo`, and a finding from a worker's `found-on-path.json`, are filed on the board whose connection lists the new name in `repos`, or refused (a finding is held) with the name. Each queued run held for a moved repository is one `needs_attention` item, and `move_ticket` files it on the owning board, then comments, records the decision, cancels it here and removes it from the queue.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/repo-holds/owning-board.test.ts src/ticket-mode/repo-holds/moved-signals.test.ts src/ticket-mode/repo-holds/move-route.test.ts src/ticket-mode/tracker-write-route.test.ts src/ticket-mode/connections.test.ts src/mcp/move-tool.test.ts src/mcp/tracker-tools.test.ts src/ticket-mode/hook-tracker-routes.test.ts
```
