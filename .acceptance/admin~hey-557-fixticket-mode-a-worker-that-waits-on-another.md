Acceptance:

```bash
pnpm run typecheck
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/waiting/pool-wait-ticket-pulls.test.ts src/ticket-mode/pool/waiting/pool-wait-deadline.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-read.test.ts src/ticket-mode/worker-files/outcome-and-wait-rules.test.ts
```
