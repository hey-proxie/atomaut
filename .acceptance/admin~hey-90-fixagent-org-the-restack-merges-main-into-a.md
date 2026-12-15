HEY-90: the restack after a merge leaves a run's recorded stack alone when a person stopped the run, it concluded, or the tracker settled its ticket, as the base merge and the found-stack restack already do (`mergesBase`). The check is made again once the sweep's reads are over, so a ticket settled meanwhile is neither pushed to nor closed.

The block runs typecheck and lint, then the tests that drive `retargetStacked` over the fake code host, and reads the guide's sentence.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-restack.test.ts src/ticket-mode/pool-restack-found.test.ts src/ticket-mode/pool-restack-order.test.ts src/ticket-mode/pool-restack-close.test.ts src/ticket-mode/pool-follow-below.test.ts
grep -n "left alone by every restack, of a stack the board recorded or one it found" docs/guide/ticket-mode.md
```

Mutation: with `if (!mergesBase(entry)) return [];` removed from `restackMembers` (`src/ticket-mode/pool-restack-members.ts`), `HEY-90: a run a person stopped, one that concluded and one whose ticket the tracker settled are not restacked from their record` fails. With `&& mergesBase(each)` removed from `writableNow` (`src/ticket-mode/pool-tracker.ts`), `HEY-90: a ticket the tracker settles while the sweep is reading is not restacked` fails.
