HEY-44: the board brings the open pull request above a merged stack member up to date with the default branch even when it holds no record of the stack, such as one made by hand. It takes the member below from the branch the pull request merges into, and says once in the log when no run on the queue has that branch.

The block runs typecheck and lint, then the tests that drive `retargetStacked` over the fake code host: the new cases for a stack the board holds no record of, the finder's pure half, and A11-248's own restack and close cases, which are unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-restack-found.test.ts src/ticket-mode/pool-found-stack.test.ts src/ticket-mode/pool-restack.test.ts src/ticket-mode/pool-restack-close.test.ts
grep -n "stack the board did not build" docs/guide/ticket-mode.md
```

Mutation: with `const found = await findStacks(ctx, entry);` in `retargetEach` (`src/ticket-mode/pool-tracker.ts`) replaced by `const found = { members: [], unplaced: [] };`, `HEY-44: a pull request based by hand on a merged member's branch is restacked on main once, and the card says so` fails.
