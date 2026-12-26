A `Partial:` line that names the step still to come, such as `step 2 of 2 continues after this merges` (a11ign/screenreader-worker #140), is read as finishing the step before it, so the board queues the step that remains on the same ticket (HEY-191). `reviewer-toggle-and-ticket-steps.test.ts` runs the pool from the merge to the start of step 2.

Acceptance:
```bash
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/plan-checks/plan-steps.test.ts src/ticket-mode/queue/queue-partial-continue.test.ts src/ticket-mode/pool/reviewers/reviewer-toggle-and-ticket-steps.test.ts
```
