The monitoring log store gets 256 MiB of query memory in a 512 MB container and runs two queries at a time, `atomaut errors` asks a query again that the store had no memory for, and a rule Grafana could not run is a board item that names it (HEY-322).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/errors.test.ts src/ticket-mode/failure-alerts/sweep.test.ts src/monitoring/install.test.ts
```

Mutation: empty `RETRY_AFTER_MS` in `src/ticket-mode/failure-alerts/errors.ts`, and the retry tests in `src/mcp/errors.test.ts` fail.
