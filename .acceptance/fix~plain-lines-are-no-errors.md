The board states that five of its log lines are information, so the monitoring rules no longer count them as errors for the words they quote: a check it reran, a rerun that passed, a worker it woke for a failed wait, an action its operator took, and an instance the watchdog leaves to start.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-checks/pool-checks-rerun.test.ts src/ticket-mode/pool/pool-wait-wake-log.test.ts src/ticket-mode/watchdog.test.ts src/ticket-mode/operator/sweep.test.ts
```
