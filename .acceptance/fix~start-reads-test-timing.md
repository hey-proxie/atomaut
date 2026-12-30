Each case of the pool's reads before a start ends its reads itself, and only the two cases about a read that is cut off let one run into its limit.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-start/pool-start-reads.test.ts
```
