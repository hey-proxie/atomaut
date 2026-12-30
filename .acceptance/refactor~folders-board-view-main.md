Files of `src/ticket-mode/board-view` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. This is the first of two: the folder is under the limit only after the second. No file that moves is started by path from outside the repository. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-view/file-holds/file-release.test.ts src/ticket-mode/board-view/file-holds/merges-without-harm.test.ts src/ticket-mode/board-view/file-holds/moved-paths.test.ts src/ticket-mode/board-view/file-holds/overlap-hold/claims.test.ts src/ticket-mode/board-view/file-holds/overlap-hold/path-overlap.test.ts src/ticket-mode/board-view/file-holds/overlap-holds.test.ts src/ticket-mode/board-view/file-holds/small-review-overlap.test.ts src/ticket-mode/board-view/run-view/ci-note.test.ts src/ticket-mode/board-view/run-view/settled-decisions.test.ts src/ticket-mode/board-view/steps/plan-steps/after-merge.test.ts src/ticket-mode/board-view/steps/plan-steps/card-lines.test.ts src/ticket-mode/board-view/steps/plan-steps/declaration.test.ts src/ticket-mode/board-view/steps/repeating-step.test.ts src/ticket-mode/board-view/steps/step-parts.test.ts
```
