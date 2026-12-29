## What

A worker can wait on another ticket's pull request being opened or merged, not only on the ticket being done. The wait ends with the ticket still open, and the relation the board made for it is removed (HEY-557, step 2 of 2).

## Acceptance

```bash
pnpm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/waiting/pool-wait-ticket-pulls.test.ts src/ticket-mode/pool/waiting/pool-wait-deadline.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-read.test.ts src/ticket-mode/worker-files/outcome-and-wait-rules.test.ts
```
