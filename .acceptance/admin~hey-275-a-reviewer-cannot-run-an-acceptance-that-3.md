A reviewer that can give no verdict writes why to `review-blocked.json` in its checkout. The board shows the reason on the run's card and the pull request's line, asks the worker once when the acceptance is at fault, lists the pull request in `needs_attention` otherwise, and starts no other reviewer for that commit by itself (HEY-275, step 3 of 3).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/review-blocks/review-blocks.test.ts plugins/atomic-reviewer/blocked-file.test.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port.test.ts src/ticket-mode/reviewer-after-restart/restart-reviewers.test.ts src/ticket-mode/unrouted-waits/detect.test.ts src/ticket-mode/reviewer-port.test.ts src/plugins/fakes/reviewer.test.ts
```

Consumer-declaration: none -- `blockedOf` is an optional method, and a reviewer plugin without it behaves as before.
