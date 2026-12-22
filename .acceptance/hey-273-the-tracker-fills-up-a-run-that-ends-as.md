A tracker count that reaches the warning mark (90% of the limit) runs one archive pass at once, with the short waits, and the mark is armed again once a count falls to 85%. A `checked` run says whether its ticket is finished: the board closes a finished one with nothing left, lists each one it leaves open, and lists the older runs that did not say in one item (HEY-273).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/checked-runs/sweep.test.ts src/ticket-mode/tracker-upkeep/sweep.test.ts src/ticket-mode/tracker-upkeep/create-refused.test.ts src/ticket-mode/outcome.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/repo-holds/moved-signals.test.ts src/ticket-mode/worker-files.test.ts src/install/house-notes.test.ts
```

Mutation: in `src/ticket-mode/checked-runs/sweep.ts`'s `trackerLeft`, leave out `childrenLeft(ticket)`, and "HEY-273: a finished run with an open sub-issue does not close its ticket" fails.

Consumer-declaration: the outcome file's `checked` kind gains `finished`, `left` and `who`; no host file key changes.
