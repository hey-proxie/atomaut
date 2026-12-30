Step 2 of 3 of HEY-610. The board turns a sandboxed command's pid into the host's, so its lease names its run, counts in full and shows its use; a command with no scope is booked at all it is allowed; peaks of 0 bytes are dropped; and the board ends a review's sandbox whose outer side has gone.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/sandbox-pid.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/jobserver/booking.test.ts src/ticket-mode/jobserver/lease-memory.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/run-scope/cut-off-sandboxes.test.ts
```
