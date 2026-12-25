The trace ingest reads and writes only what is new. A SQLite index beside `events.ndjson` says where each event is and which ones still wait. A correction is appended and its old line overwritten with newlines, so the file keeps one line per id without being rewritten. Calls are keyed and duplicates checked on every run; wake outcomes stay hourly. With no history the ingest asks for 1 GB of memory, not 6 GB.

Not proven here: the same events, report and duplicates on the real store, and the under 1 GB and under 30 s targets on it. `scripts/trace-store-compare.ts` proves them on the host that has that store.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/trace src/packaging/trace-store-readers.test.ts src/packaging/trace-wake-outcome.test.ts src/packaging/trace-store-compact.test.ts
```
