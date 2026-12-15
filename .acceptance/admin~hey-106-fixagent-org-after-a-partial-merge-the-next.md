HEY-106: after a partial merge, the board queues the next plan step even when the run's record already held the merged step as open (a round on step 1's pull request carried the record while step 2 was held back), `queue` on a finished ticket queues the plan step that remains or says why it queued nothing, and `needs_attention` names the remaining step and `queue(keys: ["KEY"])` as the action that starts it.

- `afterMergeOf` reads the run's steps without the record of the step merging: a recorded step of the same number that is open or names one of them is the step merging, not a step going backwards. A step of other pull requests that is not open still stalls.
- `queue` on a finished run is never answered "already queued": `next-step` (with the step) or `finished` (with why). "Already queued" is said only of a queued run.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/queue-held-remainder.test.ts src/ticket-mode/queue/queue-rechoose.test.ts src/ticket-mode/plan-steps.test.ts src/mcp/action-tools.test.ts src/mcp/needs-attention.test.ts src/ticket-mode/queue/queue-stacked-step.test.ts
```

Mutation: make `recordedBefore` keep every record, and the held-remainder and plan-steps tests fail; make `nextStepRun` keep the open record, and the one-step-1 and queue-rechoose tests fail; stop `queueOnChoice` treating a finished run apart, and the five finished-run cases fail.
