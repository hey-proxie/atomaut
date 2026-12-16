On the pass that reads a restart (a boot, a new herdr start, or the instance's own start) the board starts again every reviewer the restart left without a pane (HEY-141, step 2 of 3), by the path behind `review{restart:true}`. Only a pull request's current head is judged. A re-review is started again when herdr's own restart cut it short, with what the lost one was told. A verdict the reviewer had written is posted through the door instead, and a head waiting on a scheduled retry keeps that retry.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-after-restart src/ticket-mode/pool-resume-reviewers.test.ts
```

The tests drive fakes for herdr, the code host and the reviewer, so they say nothing about a live herdr restart.

Consumer-declaration: none -- no host file key or contract changes.
