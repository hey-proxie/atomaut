# HEY-490 step 2 of 3: refuse new synchronous calls

Every module the board's threads and bundled plugins load is held to a count of its own synchronous disk, program and SQLite calls
(`blocking-calls.baseline.json`, `fileCalls`). The test fails on a count over the one listed, a module not listed and a count higher
than needed; a count raised against the base fails too. No product code changes.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/request-threads/board-thread-sync-guard.test.ts src/ticket-mode/request-threads/request-thread-guard.test.ts src/ticket-mode/request-threads/synchronous-calls.test.ts src/ticket-mode/request-threads/base-counts.test.ts src/packaging/git-spawn/git-spawn-classification.test.ts src/packaging/blocking-calls/blocking-calls-ratchet.test.ts
```
