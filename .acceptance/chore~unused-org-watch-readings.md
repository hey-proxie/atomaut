`org-watch` still says when main is red, and is silent when it is green. `board:liveness` still judges the board report's schedule. Only code that nothing called is gone.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/metrics/org-watch.test.ts src/packaging/board/board-discussion.test.ts src/packaging/board/board-liveness.test.ts src/packaging/board/board-report-smoke.test.ts
```
