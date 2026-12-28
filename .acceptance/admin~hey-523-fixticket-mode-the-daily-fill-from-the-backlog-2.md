While a command of a ticket a person queued waits for cores, a command of a ticket the board queued itself is not served before it: it is served last, says behind which command it waits, its elastic lease does not grow, and a person's elastic lease shares no core with it. A filled run that only waits for a clock or an outside event holds no other filled ticket. No lease already given is taken back. It is not held back when its run already holds a lease, or behind a command that cannot start while the live runs use what they use now, or that has been short of memory for 10 minutes: each could wait on the filled run itself.

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-gives-way.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/jobserver/elastic-gives-way.test.ts src/ticket-mode/filled-tickets/give-way.test.ts
```
