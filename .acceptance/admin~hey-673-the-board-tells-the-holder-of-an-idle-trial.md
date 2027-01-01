The board no longer raises a process to `oom_score_adj` 500 in a memory-limited scope that a command made for itself, so a browser's tab is ended before the test runner there (HEY-673, step 2 of 2).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/pane-score.test.ts src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/review-cap/review-cap.test.ts
```
