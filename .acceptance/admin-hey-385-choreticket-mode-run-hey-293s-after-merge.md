A ticket with nothing before merge and no pull request now has its After-merge lines listed as checks, and is completed, when its run ends `checked` with `"finished": false` (HEY-385).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-next-steps.test.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/ticket-source/ticket-comments.test.ts
```
