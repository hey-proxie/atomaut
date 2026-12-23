A feedback round that answers the review with a comment and no push ends `reviewed`, whatever the comment says, and the review sweep starts a re-review that is given it. If the re-review repeats the finding against a decision, the deciding agent gets both texts. A run that is already Needs you for a block reads Awaiting review while the reviewer looks at that block again (HEY-277).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-dispute-rereview.test.ts src/ticket-mode/board-view/rereviewing.test.ts src/ticket-mode/feedback-round-end.test.ts src/ticket-mode/pool-feedback-round-end.test.ts src/ticket-mode/queue-view.test.ts
```

Mutation: in `src/ticket-mode/pool-feedback-round-end.ts`'s `blockedPull`, leave out `ctx.codeHost.refreshPull?.(url)`, and "HEY-277: a reply by the workers' App posted seconds before the run ends is seen, though the host had cached the comments" fails.
