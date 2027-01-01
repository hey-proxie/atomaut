The board reads a run that ended at its first failure (HEY-680, step 2 of 5): the merge-queue reader and the reasons for red checks name the job that failed although GitHub lists it as cancelled, and a cancelled run is rerun whole.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/merge-flow/merge-queue/queue-failure-ended-run.test.ts plugins/github/merge-flow/merge-queue/queue-failure.test.ts plugins/github/checks/check-runs.test.ts plugins/github/event-operations-async.test.ts src/ticket-mode/check-failures/read-failures.test.ts src/packaging/wake-orders/wake-ci-rerun-on-5xx.test.ts
```
