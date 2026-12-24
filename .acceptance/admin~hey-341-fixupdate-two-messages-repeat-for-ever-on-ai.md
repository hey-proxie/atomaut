herdr's opencode integration is installed, checked and named only on a host that has opencode (an `opencode` program on the PATH, or its config directory). A head another process did not write is no longer copied from the reviewer memory file over the pool's newer one, so a reviewer's later heads are remembered; the look of a started head also keeps its seat, so a review is still counted once the seat is given up (HEY-341).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/herdr-integrations-wanted.test.ts src/install/herdr-upkeep.test.ts src/install/onboard.test.ts src/install/doctor/herdr-rows.test.ts src/ticket-mode/pool-reviewers.test.ts src/ticket-mode/outcomes/review-end.test.ts src/ticket-mode/review-command.test.ts
```

Mutation: make `adoptWrittenHeads` set every head of the file, and the second-head test and the removed-seat test fail; drop the `name !== "opencode" ||` condition's second half so opencode is always wanted, and the hosts-without-opencode tests fail.

Consumer-declaration: none -- no host file key or contract changes.
