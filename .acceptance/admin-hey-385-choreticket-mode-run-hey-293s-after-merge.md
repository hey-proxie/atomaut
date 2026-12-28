A ticket with no pull request now has its After-merge lines listed as checks when its run ends `checked` with `"finished": false` and `"onlyAfterMerge": true` and is completed only once those checks passed or a person superseded them (HEY-385).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-next-steps.test.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/ticket-source/ticket-comments.test.ts src/ticket-mode/ticket-source/outcome.test.ts
```
