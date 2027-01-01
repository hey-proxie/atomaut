break-check reads the tests that a run without a fault skipped, from a report or from the output of `node --test`, rstest and unittest, and says them beside `NOT CAUGHT`.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/break-check/one-run/output-verdict.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/verdict.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/trials.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/table.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/journal.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/break-check-skipped.e2e.test.ts
```

Consumer-declaration: none -- no file a host or project declares changes.
