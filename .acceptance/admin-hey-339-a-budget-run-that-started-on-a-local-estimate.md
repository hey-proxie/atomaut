# Count every live budget run, after a local estimate and after a restart (HEY-339)

A share that no connection holds is told to the board with `hold`, after a local estimate and after a board restart. The ask is tried again before an estimate, a started board answers no new ask for 5 s, and the one-job allowance has a ceiling.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test --test-force-exit src/ticket-mode/jobserver/budget-command-hold.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/jobserver/share-hold.test.ts src/trace/memory-share.test.ts
```
