# HEY-435: a requeued pull request is watched, and a job with no failed test is named by the error it ended on

A followed pull request the board queued again is under "watching" until it is thrown out again, ten minutes pass with it neither queued nor armed, or another cause waits on a person. A failed job whose log names no failed test is named by the error it ended on; the item, `pr` and a worker's round read the log through one reader.

The proof runs the lane (`queue-removal.test.ts`), the reader and `pr`'s excerpt over real lines of job 160602881870, and the round's brief.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/followed-pulls/queue-removal.test.ts src/ticket-mode/check-failures/job-failure.test.ts src/ticket-mode/check-failures/log-excerpt.test.ts src/ticket-mode/pool-merge-queue/flaky-test-reruns.test.ts src/ticket-mode/pool-checks/pool-checks-rerun.test.ts
```
