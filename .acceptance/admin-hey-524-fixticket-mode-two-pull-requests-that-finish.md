Pull requests that finish one plan step together, each with a `Part-of:` line and a `Partial:` line saying the step finishes when the others have merged, no longer queue the step again once all have merged. When the step is the last one the board completes the ticket (HEY-524).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/partial-pulls/parts-finish-step.test.ts src/ticket-mode/worker-files/outcome-and-wait-rules.test.ts src/ticket-mode/board-view/step-parts.test.ts src/ticket-mode/pool/plans/pool-step-parts.test.ts
```

Mutation: in `src/ticket-mode/queue/queue-declarations.ts` drop the call of `finishedByParts` in `declare`, and the two-bodies tests fail.
