Runs stop waiting for memory the host has (HEY-615). Full swap raises the memory floor only while memory stalls, a test run adds nothing for workers once three runs of its size were measured, and the board logs each memory wait at its start and its end.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/floor.test.ts src/ticket-mode/jobserver/worker-memory.test.ts src/ticket-mode/jobserver/memory-wait-log.test.ts
```
