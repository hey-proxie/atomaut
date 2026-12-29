A new-ticket writer that finds nothing to file ends its request as Done instead of Failed: no retry, nothing in Needs you, no error line. The reason goes to the log and one comment of the ticket whose run asked, and the After-merge checks and dependency sweep that waited on the request move on (HEY-555, step 2 of 2).

Acceptance:
```bash
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-filing/nothing-to-file.test.ts src/ticket-mode/run-filing/writer.test.ts src/ticket-mode/worker-files/worker-files.test.ts src/ticket-mode/outside-calls/failed-retry.test.ts src/ticket-mode/after-merge/work.test.ts src/ticket-mode/pool-tracker/pool-check-work.test.ts src/ticket-mode/dependency-updates/sweep/writer-places-and-retries.test.ts
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config ui/rstest.config.ts ui/src/notifications/notifications-model.test.ts ui/src/notifications/notifications.test.tsx ui/src/run-detail/run-detail-timeline.test.tsx
```
