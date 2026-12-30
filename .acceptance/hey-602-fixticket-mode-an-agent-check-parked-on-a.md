The board now closes an After-merge check that a runner has but could not answer in its tries: `failed`, got no result, with a follow-up. A check newly routed with no try left gets one.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/spent-tries.test.ts src/ticket-mode/pool/checks/pool-check-windows.test.ts src/ticket-mode/pool/checks/pool-check-journal.test.ts
```
