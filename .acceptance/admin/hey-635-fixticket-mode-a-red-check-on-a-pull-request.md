A red check on a pull request no ticket holds is rerun once for its head, and then listed under needs you (HEY-635).

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/ticketless-pulls/red-gate.test.ts src/ticket-mode/ticketless-pulls/sweep.test.ts src/ticket-mode/followed-pulls/following.test.ts src/mcp/attention/board-signal-items.test.ts
```
