# The job server serves suites in turn, on their least cores (HEY-552, step 1 of 2)

`atomaut budget run --suite` asks for a test suite's lease: 3 cores or more, never under them, in the order suites asked, on a host under no pressure, with memory for it. A later suite that fits what the first cannot use starts, for up to 5 minutes. A heavy system service has memory held for it. Nothing marks a run as a suite's by itself until step 2.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/desk-suites.test.ts src/ticket-mode/jobserver/suite-op.test.ts src/ticket-mode/jobserver/budget-command-suite.test.ts src/ticket-mode/jobserver/booking.test.ts src/ticket-mode/jobserver/reservation.test.ts src/ticket-mode/host-pressure/sample.test.ts
```
