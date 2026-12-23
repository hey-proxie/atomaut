A round that is queued or running holds its pull requests out of the merge queue (`hold:board`, auto-merge off, dequeued), and the work gate and `arm-pr` leave a pull request a person drafted or took out of the queue (HEY-305, step 1 of 3).

`outside-arm-person-hold.test.ts` and `merge-holds/sweep.test.ts` replay #2603's timeline of 2026-12-22 on the fake code host. `merge-queue.test.ts` pins the order of label, auto-merge and dequeue.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/person-hold.test.ts src/pr-armed-state.test.ts src/packaging/outside-arm-person-hold.test.ts src/ticket-mode/merge-holds/sweep.test.ts plugins/github/merge-queue.test.ts plugins/github/rows/armed-state.test.ts
```
