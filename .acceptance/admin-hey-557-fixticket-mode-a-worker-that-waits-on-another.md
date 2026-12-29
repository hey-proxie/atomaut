## What

A worker's wait on another ticket ends when the `until` it wrote passes, and the relation the board made for that wait is removed. A relation a person made stays. A refused Start anyway says what holds the run and the call that ends a ticket wait (HEY-557, step 1 of 2). The wait on a pull request is step 2.

## Acceptance

```bash
pnpm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/waiting/pool-wait-deadline.test.ts src/ticket-mode/pool/waiting/pool-ticket-wait.test.ts src/ticket-mode/queue/queue-blocker-wait.test.ts src/ticket-mode/queue/start-anyway-refusal.test.ts src/ticket-mode/decisions/start-anyway-route.test.ts
```
