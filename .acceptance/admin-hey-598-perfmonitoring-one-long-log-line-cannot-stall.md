One long log line cannot stall the board while it is checked for secrets (HEY-598): every secret pattern takes time in line with a line's length, a stored row of more than 65,536 characters is hidden unread, and stored rows are judged in short turns.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/secret-time.test.ts src/monitoring/secret-text.test.ts src/monitoring/read-door/hidden.test.ts src/monitoring/read-door/door.test.ts src/monitoring/read-door/bounds.test.ts src/ticket-mode/monitoring-read/route.test.ts
```
