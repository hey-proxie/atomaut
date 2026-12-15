Step 1 of 2 of HEY-92. The publish protocol, `publishBriefText` (from `worker-files.ts`) and `publishResult` (from `pool-outcome.ts`), moves unchanged into the leaf `src/ticket-mode/publish-protocol.ts`, and `src/plugins/publishing-helpers.ts` imports it from there. A change to `worker-files.ts` or `after-merge/checks.ts` no longer selects the tests that only reach them through a publisher's helpers: 67.0% and 67.9% of the suite before, about 34% and 35% after. Both old paths re-export, so no other importer changed. `src/plugins/publishing-helpers-reach.test.ts` is the guard.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/plugins/publishing-helpers-reach.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/pool.test.ts src/plugins/fakes/publisher.test.ts plugins/slack
```

Mutation: in `src/plugins/publishing-helpers.ts`, import `publishBriefText` from `../ticket-mode/worker-files.ts` and `publishResult` from `../ticket-mode/pool-outcome.ts` (the base's two imports), and the "reach neither worker-files.ts nor pool-outcome.ts" test fails, naming the chain.

Consumer-declaration: none -- no host file key or plugin contract changes; `PublishingHelpers` in `src/plugins/manifest.ts` is unchanged.
