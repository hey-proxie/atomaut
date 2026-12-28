A test run that began on one core gets more when the host frees them.

`src/ticket-mode/jobserver/wide-lease.host.e2e.test.ts` shows it with real systemd scopes. It is not in the block: it needs a user bus and 8 CPUs, and runs with `ATOMAUT_HOST_TESTS=1`.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/wide.test.ts src/ticket-mode/jobserver/desk-wide.test.ts src/ticket-mode/jobserver/could-hold.test.ts src/ticket-mode/jobserver/budget-command-wide.test.ts
```
