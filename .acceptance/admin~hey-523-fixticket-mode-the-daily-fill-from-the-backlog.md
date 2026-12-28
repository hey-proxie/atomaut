While a command of a ticket a person queued waits for cores, a command of a ticket the board queued itself is not served before it: it is served last, says behind which command it waits, and its elastic lease does not grow. No lease already given is taken back. A run that already holds a lease is not held back when it asks again.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-gives-way.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/desk.test.ts
```
