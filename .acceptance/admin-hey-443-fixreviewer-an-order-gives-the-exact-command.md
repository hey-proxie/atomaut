Every order a reviewer gets carries the command that posts its verdict, a verdict written as JSON is found and its body posted, and a reviewer that ended with no verdict posted is prompted or reposted within 2 minutes (HEY-443).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/port/posting-order-sent.test.ts plugins/atomic-reviewer/port/posting-order.e2e.test.ts plugins/atomic-reviewer/port/verdict-json.test.ts plugins/atomic-reviewer/stalled.test.ts src/ticket-mode/reviewer-stall/first-attempt.test.ts src/ticket-mode/server/feedback-sweeps.test.ts
```
