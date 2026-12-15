A pull request that departs from a plan decision whose premise it shows is false gets the verdict `needs a decision`: a comment review, which the board puts before a person as a Needs-you card holding both readings, in place of a block no worker can clear. The worker is told to ask for that decision before it pushes a departure.

`pool-decision-verdict.test.ts` is the Done-when test: the verdict reads `needs-decision`, the card carries both readings, and no round starts. `worker-files.test.ts` holds the worker's instruction. The door's cases need `jq` on PATH and skip without it.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-decision-verdict.test.ts src/ticket-mode/decision-verdict.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/reviewer-port.test.ts src/packaging/review-verdict.test.ts src/packaging/door-refuses-second-review.test.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port.test.ts
```
