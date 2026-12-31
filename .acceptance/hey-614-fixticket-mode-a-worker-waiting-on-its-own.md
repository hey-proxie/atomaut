A worker's `sleep` over 60 seconds on a line that neither watches nor reads CI is refused with how to wait on its own process, not as a CI wait. A watch, or a pause with a CI read, is refused as before. The first work round's brief carries the review round's own-process rule.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/hook/ci-wait.test.ts src/ticket-mode/worker-files/review-round-briefs.test.ts
```
