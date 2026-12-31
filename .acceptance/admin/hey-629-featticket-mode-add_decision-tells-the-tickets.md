# HEY-629: add_decision tells the ticket's live worker at once

A decision recorded with `add_decision` is typed, in one line, to the ticket's live run, and the answer says whether it was.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/decision-telling/tell-decision.test.ts src/mcp/action-tools.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/request-threads/board-thread-sync-guard.test.ts src/packaging/blocking-calls/blocking-calls-ratchet.test.ts
```
