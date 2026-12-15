HEY-89: in a stack made by hand, which the board holds no record of, a finished run's member follows the branch of the open pull request below it. In a three-member stack the top one is brought up to date once the restack has moved the middle one, and again on a push to it. The restack after a merge (HEY-44) gets two fixes on the same path: it does not push to a run taken up while the sweep was reading, and the head a run ended at follows a merge the host makes after it has answered.

The block runs typecheck and lint, then the tests that drive `retargetStacked` over the fake code host: the follow's own cases, the existing stack tests the plan names, and the guide's sentence.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-follow-below.test.ts src/ticket-mode/pool-restack-found.test.ts src/ticket-mode/pool-restack.test.ts src/ticket-mode/pool-restack-order.test.ts src/ticket-mode/pool-restack-close.test.ts src/ticket-mode/stack-restack.test.ts src/ticket-mode/pool-stack-merge.test.ts src/ticket-mode/overlap-stack-merge.test.ts
grep -n "such a member follows its branch" docs/guide/ticket-mode.md
```

Mutation: with `const follows = await sweepFollows(ctx, entry, { urls, members: found.members, skip: decided, facts });` in `retargetEach` (`src/ticket-mode/pool-tracker.ts`) given `members: []` in place of `members: found.members`, `HEY-89: in a three-member stack the top member is given the middle member's branch once the restack has moved it` fails.
