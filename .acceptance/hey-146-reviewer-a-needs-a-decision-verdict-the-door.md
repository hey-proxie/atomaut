A `needs a decision` the verdict door refused (exit 3, a second review at an equal patch) is answered by a session answer as by a change to the ticket's Decisions (HEY-146). The board keeps the refused ask on the head's look with the time it was kept (`Look.askedAt`). One reading, `keptAskAnswer`, says whether a person answered it: the Decisions changed since the look, or the run's batch has a session answer newer than the ask (a look kept before `askedAt` counts answers since `look.at`). `awaitsAnswer` and the card (`decisionOwed`) use it. Over a standing block (case A), `rereviewFor` re-reviews once, quotes the answer, counts no round, and keeps the brief a block's (`askedDecision` absent). After a rebase that keeps the patch (case B), the retry's fresh reviewer is briefed as the block's re-review with the answer and the Decisions change, and stays a first-review start.

The re-review prompt (`plugins/atomic-reviewer`) names the standing block by its own commit (`standingBlockCommit`, over the reviewer account's own blocks only, by the core's `isReviewerAuthor` which the board helpers now hand the plugin), since after a rebase the block is at an earlier commit than the head and the door's `names_review` looks for that one.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-decision-verdict.test.ts src/ticket-mode/pool-decision-rereview.test.ts src/ticket-mode/pull-review-route.test.ts plugins/atomic-reviewer/port.test.ts plugins/atomic-reviewer/prompt.test.ts
npm run typecheck
```

Mutation: make `awaitsAnswer` read `decisionsChangeSince(look, heldBy(ctx, url)).length === 0` alone again and the case B session test fails; make `keptAskSince` return `look.at` and the "given before the ask was refused" tests fail.

Consumer-declaration: none -- no host file key changes; the reviewer memory file gains an optional `askedAt` per look; an older board ignores it.
