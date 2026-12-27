A test that waits for a process to end takes a process that ends while its state is read as ended. The three tests that had their own copy of that check share one.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/processes/process-running.test.ts src/packaging/slow-core/slow-core.e2e.test.ts
```
