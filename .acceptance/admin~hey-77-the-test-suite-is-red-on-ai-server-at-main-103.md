HEY-77: the suite passes on a host that has no `jq`. A test that runs `jq` skips with a reason that names it, and on a GitHub runner a missing `jq` fails the file instead. Five other tests read the machine (a tmpfs `/tmp`, the length of the temp directory, a newer kernel in `/boot`, the real `herdr`, a ticket run's `AGENT_ORG_TICKET`) and are now isolated from it.

The block runs typecheck and lint, then the helper's test and every test file this change edits. With `jq` on `PATH` nothing is skipped for it; without it, off a GitHub runner, the tests that run it show as skipped with the reason.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/needs-program.test.ts src/ci-one-run-per-push.test.ts src/disk-headroom.test.ts src/packaging/auto-arm-stack-merge.test.ts src/packaging/auto-arm-workflow-honours-hold.test.ts src/packaging/door-finalises-review-claim.test.ts src/packaging/door-refuses-second-review.test.ts src/packaging/door-refuses-stale-head.test.ts src/packaging/door-retries-a-failed-mint.test.ts src/packaging/host-units.test.ts src/packaging/reviewer-environment-verdict.test.ts src/packaging/wake-order-shape.test.ts src/ticket-mode/serve-ticket-only-host.test.ts src/tmp-fixtures-are-removed.test.ts
```

History: full

Mutation: with `outsideATicketRun` taken out of `runModule`'s environment, `loading the gate on a host with no primary keeps its refusal` fails on any machine; with the throw taken out of `src/lib/needs-program.ts`, `on a GitHub runner a missing program throws and is never a skip` fails.
