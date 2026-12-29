The trace reports and the publisher read what they print through the store's index instead of parsing all of `events.ndjson` (HEY-565). The tests compare each report from the index with the same report from `readStore`, count what a page reads from `/proc/self/io`, check the query plans, assert the kinds and span each report selects, the rebuild of a version 1 index, a store with no index, the ingest's unchanged limits and the publisher's lease.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/trace/store/report-queries.test.ts src/trace/store/report-io.test.ts src/trace/store/trace-index.test.ts src/trace/store/ingest-io.test.ts src/trace/reports/memory-share.test.ts src/trace/store/report-selections.test.ts
```

Mutation: in `src/trace/store/report-queries.ts`, drop the `UNION` of pull request subjects from `about`, and the row page's case fails.
