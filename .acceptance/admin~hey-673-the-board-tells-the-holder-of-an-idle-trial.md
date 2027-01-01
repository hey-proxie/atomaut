The board asks the fleet for its idle-trial notices once a minute, also when no run waits for boxes, and delivers each as it does a question (HEY-673, step 1 of 2).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/fleet-trial-waits/notices.e2e.test.ts src/ticket-mode/fleet-trial-waits/notices-off.e2e.test.ts src/ticket-mode/fleet-trial-waits/sync.e2e.test.ts src/ticket-mode/fleet-trial-waits/failures.e2e.test.ts src/ticket-mode/fleet-trial-waits/call.e2e.test.ts src/ticket-mode/fleet-trial-waits/pure.test.ts
```
