Step 1 of 3 of HEY-490. When the board thread is held for more than 1 s, the journal gets one line (`level=info`, at most one a minute) with the length, the processor time and the call with up to three frames of ours, taken from Node's sampled CPU profile. `check_in`, `/api/health` (`figures.loopHolds`) and the metrics sender get the last hour's count and longest hold. It moves no call off the thread.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/loop-holds/naming.test.ts src/ticket-mode/loop-holds/record.test.ts src/ticket-mode/loop-holds/watcher.test.ts src/ticket-mode/loop-holds/watcher.e2e.test.ts src/ticket-mode/health-route.test.ts src/ticket-mode/health-route.e2e.test.ts src/ticket-mode/failure-alerts/sweep.test.ts src/mcp/check-in/check-in-tool.test.ts
```
