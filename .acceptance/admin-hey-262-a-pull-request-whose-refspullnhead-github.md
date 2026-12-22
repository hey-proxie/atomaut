A pull request whose `refs/pull/N/head` GitHub never made is reviewed from its head branch when the branch is at the reported head. A review checkout that stays refused for 15 minutes is one `needs_attention` item with the pull request and git's error (HEY-262).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/review-head-fetch.test.ts src/ticket-mode/review-checkouts/sweep.test.ts plugins/atomic-reviewer/port.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```

Mutation: compare nothing in `whyBranchCannotStandIn` (answer `null` after the fetch), and the "branch that has moved past the reported head" test fails.

Consumer-declaration: none -- no host file key or contract changes.
