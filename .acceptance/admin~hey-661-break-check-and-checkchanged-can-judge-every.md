break-check judges a test that reads a lock's holder, a copy names its checkout's origin, and a test run by hand in a ticket run leaves no link in TMPDIR (HEY-661).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/test-host/test-host.test.ts src/test-host/session-memory-folder.e2e.test.ts src/break-check/one-run/isolation.test.ts src/break-check/one-run/isolation-locks.e2e.test.ts src/break-check/copies/copy-repository.e2e.test.ts src/break-check/copies/copy-repository-origin.e2e.test.ts
```
