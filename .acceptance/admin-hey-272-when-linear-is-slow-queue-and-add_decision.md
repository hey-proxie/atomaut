Step 2 of 3 of HEY-272. A post on a ticket the tracker says does not exist is tried three times, recorded once in `missing-tickets.json` beside the queue file, and not tried again, after a restart too. A comment posted by hand on the ticket clears the record.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/missing-tickets/post.test.ts src/ticket-mode/missing-tickets/pool-sites.test.ts src/ticket-mode/after-merge/sweep.test.ts src/ticket-mode/pool-closed-work.test.ts src/ticket-mode/reliability/sweep.test.ts src/ticket-mode/unrouted-waits/sweep.test.ts src/ticket-mode/pool-wait-cycles.test.ts src/ticket-mode/tracker-write-route.test.ts plugins/linear/linear.test.ts plugins/github-issues/source.test.ts
```

Consumer-declaration: none -- nothing a consumer sets changes.
