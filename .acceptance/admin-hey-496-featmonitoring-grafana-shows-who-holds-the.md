"What holds us back" now names each host's bottleneck, and shows who holds the cores and memory, which commands wait for cores and how many tickets wait (HEY-496).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-figures src/monitoring/what-holds-us-back.test.ts src/ticket-mode/server/budget-waits-wiring.test.ts src/packaging/blocking-calls/blocking-calls-ratchet.test.ts
```
