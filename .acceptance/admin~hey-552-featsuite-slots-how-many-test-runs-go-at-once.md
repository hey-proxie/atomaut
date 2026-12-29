# A suite starts on its lease, and the count of two goes (HEY-552, step 2 of 2)

A test suite starts when the job server leases it its least cores and memory on a host under no pressure, first asked first served. There is no fixed count of suites. A run of 1 to 4 named test files takes no slot and waits for no suite. With no answer from the job server the host's own figures decide. A suite books what its command's runs have peaked at plus 100 MB for each added worker, and no core is kept for a run short of memory.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/suite-slots/suite-admission.e2e.test.ts src/suite-slots/named-files.test.ts src/suite-slots/local-admission.test.ts src/suite-slots/parked-lease.test.ts src/ticket-mode/jobserver/parking.e2e.test.ts src/ticket-mode/jobserver/suite-memory.test.ts
```
