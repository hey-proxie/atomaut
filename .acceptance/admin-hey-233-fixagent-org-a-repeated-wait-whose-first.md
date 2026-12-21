# HEY-233: a repeat already late at its first reading is prompted

`watchStall` sends the wake when the pass wrote a new `woke` (its `at` differs from the earlier note's), not only when there was none before.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-wake-log.test.ts src/ticket-mode/pool-wait.test.ts
```
