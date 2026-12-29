Five files of `src/trace` over 300 lines are split by what they do: the store, the publishing, the freshness check, the process map and the swimlane. Each keeps its path, and its parts are in a folder named for it. The code is moved, not rewritten; types written out in a function's head have a name now, and the constants of time come from `trace-time.ts`. Small re-exports of `publish-program.ts` and `freshness-program.ts` are gone, and those of `store.ts` stay. The two guards that name one of the files by its path name the part that holds the code now. In the test of `whyRun` the fixture gained `rows: {}` and the result a `?? ""`, for the type check. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/haiku-tier/haiku-tier-report.test.ts src/packaging/haiku-tier/haiku-tier.test.ts src/packaging/source-guards/state-directory-spelled.test.ts src/packaging/trace/trace-compaction-spend.test.ts src/packaging/trace/trace-store-readers.test.ts src/trace/freshness.test.ts src/trace/freshness/freshness-healthy-schedules.test.ts src/trace/freshness/freshness-incident.test.ts src/trace/freshness/freshness-program/incident-check.test.ts src/trace/freshness/freshness-program/sessions-working.test.ts src/trace/freshness/freshness-program/store-turns.test.ts src/trace/github-reads/github-events.test.ts src/trace/github-reads/trace-github-named.test.ts src/trace/ingest/ingest-state.test.ts src/trace/ingest/trace-ledgers.test.ts src/trace/pricing/codex-turns.test.ts src/trace/pricing/trace-cost.test.ts src/trace/publish-program/arguments.test.ts src/trace/publish-program/what-is-due.test.ts src/trace/publish.test.ts src/trace/reports/map.test.ts src/trace/reports/swimlane.test.ts src/trace/store/report-queries.test.ts src/trace/trace.test.ts
```
