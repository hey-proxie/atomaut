An approved pull request the merge queue drops because GitHub could not start a job is put back once for its head: by a run's watch, by the following (`follow_pr`), and by the ticketless sweep for one that was armed when it entered the queue. The log and `check_in` name the cause and the run.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test plugins/github/merge-flow/unstarted-jobs.test.ts src/ticket-mode/queue-returns/returns.test.ts src/ticket-mode/queue-returns/sweep-return.test.ts src/ticket-mode/followed-pulls/queue-removal.test.ts src/ticket-mode/pool-merge-queue/pool-merge-queue.test.ts src/packaging/pr-state/unqueued-check-in.test.ts src/holds/person-hold.test.ts plugins/github/pulls/pull-snapshot.test.ts
```

Mutation: make `unstartedCauseOf` in `src/ticket-mode/queue-returns/unstarted.ts` return null, and every "is put back" assertion fails.

Consumer-declaration: code host contract 5.14 adds the optional `QueueFailureJob.unstarted`; a plugin of 5.13 needs no change.
