The board reads every page of a head's check list, says so when it still cannot, and `pr` and `review` give one reason (HEY-329).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-long-rollup.test.ts plugins/github/pull-snapshot.test.ts plugins/github/default-branch-checks.test.ts src/ticket-mode/unreviewed-greens/sweep.test.ts src/ticket-mode/check-verdict.test.ts src/ticket-mode/pull-route.test.ts src/ticket-mode/pull-review-route.test.ts src/mcp/pull-tools.test.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-approval-coverage.test.ts
npm run typecheck
```

Mutation: make `wholeNode` in `plugins/github/pull-snapshot.ts` return `markRequired(node)` without reading the later pages, and the green case of `pool-long-rollup.test.ts` fails.

Consumer-declaration: none -- no host file key or plugin contract field a consumer must set changes; `view.checksCut` and `view.requiredChecks` are optional.
