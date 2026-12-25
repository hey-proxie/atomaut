HEY-395: a `budget run` that queues for cores says first what would let it start, and says so in plain words when it cannot start while the runs now live are live. `check_in` lists such an ask under "Cannot start" once it has waited 10 minutes. No program is started by these tests.

On the base the waiting reply reads `waits for CPU: asks for 13 jobs, 8 free`, and `check_in` reads no budget, so the new desk, command and check-in cases fail there.

Acceptance:
```bash
npm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/queue-words.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/jobserver/reservation.test.ts src/mcp/check-in/check-in-tool.test.ts
```
