The test of a batch whose tickets are planned alone asks that each ticket gets a workspace of its own, in either order.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/tickets/batch-runs-and-outcome-watch.test.ts
```
