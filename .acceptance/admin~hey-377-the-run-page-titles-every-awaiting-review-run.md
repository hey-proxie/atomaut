The run page titles only a draft "Draft pull request. Waiting for you to approve.". Any other run on the Awaiting board is titled with its shown status, "Awaiting review" (HEY-377).

Acceptance:
```bash
pnpm --dir ui exec rstest run --config rstest.config.ts src/run-detail/run-detail-model.test.ts src/run-detail/run-detail-states.test.tsx
pnpm --dir ui typecheck
```

Mutation: in `titleOf` (`ui/src/run-detail/run-detail-model.ts`), return `CALLOUT_TITLE[board]` for every outcome on the Awaiting board, and the three cases of "the callout of a run Awaiting review that is not a draft (HEY-377)" fail.
