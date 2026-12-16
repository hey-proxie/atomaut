A pull request whose body has a `Partial:` line is briefed `Refs`, with the ticket's Decisions ahead of that word. A step worded `pass <N> of step <S> (repeats)` queues nothing when its pull requests merge and, while the run is live, asks no person: it reads Waiting, and is listed as stalled if nothing happens to it for the run's stall timeout.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/closing-word.test.ts src/ticket-mode/pool-review-closing.test.ts src/ticket-mode/board-view/repeating-step.test.ts plugins/atomic-reviewer/prompt.test.ts src/ticket-mode/stalls/detect.test.ts src/ticket-mode/stalls/sweep.test.ts
```

Mutation: drop `partial` from `isUnfinished` in `closingWordOf` and "a Partial: line that leaves the ticket to do says Refs" fails; drop `CLOSING_DEFERS` from `closingWords` and "a ticket Decision ... is told before the computed word" fails; drop the `repeats` return in `afterPartialMerge` and "every merged pass is `repeats`" fails; make `workStatus` answer `needs-you` for a merged pass and "successive merged passes queue nothing" fails; skip every finished run in `runStall` and both stall tests fail.

Consumer-declaration: none -- no host-file key, command or contract shape changes; `ReviewBrief.closing` keeps its fields.
