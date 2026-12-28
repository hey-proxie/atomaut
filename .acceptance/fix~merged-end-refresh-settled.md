A run that ends on a merged pull request starts a refresh of the tracker that nothing waits for. The fixture of `poolFixture` now removes a test's folder only once no such refresh is under way, so a slow one no longer makes the folder again after its removal and fails the suite.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-tracker/merged-end-record.test.ts src/ticket-mode/pool-tracker/merged-end-refresh.test.ts src/ticket-mode/pool/plans/merged-step-end.test.ts
```

Mutation: remove `beforeRemoval(mergedEndRefreshesSettled);` from `src/ticket-mode/pool-settle/pool-settled-fixture.ts`, and "the fixture removes a test's folder only once the refreshes of its merged ends have ended" fails.
