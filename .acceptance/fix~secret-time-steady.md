A pattern fails `src/monitoring/secret-time.test.ts` only when each of five readings is over the limit, and a quadratic pattern still is.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/monitoring/secret-time.test.ts
```
