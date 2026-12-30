Files of `src/ticket-mode/queue` move into folders named for what they do. Only paths change: no line of code differs, and no re-export is left at an old path. This is the first of two: the folder still holds 31 program files, and comes under the limit with the second, which moves `rounds/`, `review/` and `ticket-reads/`. Together they would touch more than 300 files. No file that moves is started by path from outside the repository. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/merge/queue-declarations-outcome.test.ts src/ticket-mode/queue/merge/queue-part-finished.test.ts src/ticket-mode/queue/person-actions/queue-rechoose.test.ts src/ticket-mode/queue/steps/queue-held-remainder.test.ts src/ticket-mode/queue/steps/queue-next-pass.test.ts src/ticket-mode/queue/steps/queue-next-step/early-completion.test.ts src/ticket-mode/queue/steps/queue-next-steps.test.ts src/ticket-mode/queue/steps/queue-partial-continue.test.ts src/ticket-mode/queue/steps/queue-stacked-step.test.ts src/ticket-mode/queue/steps/queue-step-release.test.ts src/ticket-mode/queue/waits/queue-blocker-wait.test.ts src/ticket-mode/queue/waits/queue-cycle.test.ts src/ticket-mode/queue/waits/queue-long-waits.test.ts src/ticket-mode/queue/waits/queue-overlap-paths.test.ts src/ticket-mode/queue/waits/queue-plan-blockers.test.ts src/ticket-mode/queue/waits/slot-free-wait.test.ts src/ticket-mode/queue/waits/start-anyway-refusal.test.ts src/ticket-mode/queue/waits/start-reads.test.ts
```
