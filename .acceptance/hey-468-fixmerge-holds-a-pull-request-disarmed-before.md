# HEY-468: a hold `disarm` placed keeps a pull request from merging, not from review

A head held by `disarm` is still reviewed, `arm` on a head with no approval ends the hand hold and asks the arm bot for nothing, and `disarm` says when no approval covers the head.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-reviewers/held-review-checks.test.ts src/ticket-mode/pull-routes/pull-arm-route.test.ts src/ticket-mode/pull-routes/pull-disarm-route.test.ts src/ticket-mode/merge-holds/by-hand.test.ts src/mcp/pull-requests/arm-tool.test.ts src/mcp/pull-requests/disarm-tool.test.ts plugins/atomic-reviewer/port.test.ts
```
