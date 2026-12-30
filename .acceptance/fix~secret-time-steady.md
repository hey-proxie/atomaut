Each secret pattern takes less than 64 times as long on a line 16 times as long, and a quadratic pattern takes more.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/monitoring/secret-time.test.ts
```
