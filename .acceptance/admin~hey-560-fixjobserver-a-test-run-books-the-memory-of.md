# A test run books a base and so much a worker (HEY-560, step 1 of 2)

A test run that names no memory, with a history that says its jobs, is booked at each kept peak with 20% over and 0.25 GB for each worker that peak had fewer, the largest of them and never under 2 GB. Its scope's limit is that booking. A running booking follows what the scope used in the last 3 minutes. The largest amount one running lease could grow back is not lent on, a run that grows is booked up to its start booking at once, and the reserve is not lent while any booking has come down.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/worker-memory.test.ts src/ticket-mode/jobserver/memory-recent.test.ts src/ticket-mode/jobserver/budget-command-limit.test.ts
```
