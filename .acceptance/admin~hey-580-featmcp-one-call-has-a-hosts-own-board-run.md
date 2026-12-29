A board's new routes start a verifier run of a check for another ticket in a worker's environment, judge it from the run's own transcript, and keep one text of at most 4000 characters that the session ask route accepts. No tool calls them yet (step 1 of 2).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/check-here/check-here.test.ts src/ticket-mode/pool-watch/board-run-reseat.test.ts
```
