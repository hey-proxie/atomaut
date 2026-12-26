When a read of the host fails, the board logs the first failure as information and the second in a row as an error that says how many times it failed. It logs no more of them until the read has answered, and then the count starts again. What the alerts say does not change.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-environment/host-alerts.test.ts
```
