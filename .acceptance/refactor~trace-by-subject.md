The modules of `src/trace` are in folders by subject, each with its tests. The programs a host starts by their path (`freshness.ts`, `otel-receiver.ts`, `publish.ts`) and `trace.ts` stay where they are. The guard that no source of `src/trace` reads GitHub's search API now reads the folders too; it read the top one only. No command changes what it does, and no test title is gone or new.

Acceptance:
```bash
set -euo pipefail
for d in src/trace src/trace/*/; do [ "$(ls -p "$d" | grep -v / | grep -vc '\.types\.ts$')" -le 20 ]; done
for f in trace freshness otel-receiver publish; do test -f "src/trace/$f.ts"; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/trace/github-reads/trace-github-named.test.ts src/trace/triage/triage-sample.test.ts src/trace/reports/growth.test.ts src/trace/shell-commands/check-time.test.ts src/trace/freshness/freshness-cli.test.ts src/trace/trace.test.ts src/packaging/source-guards/no-search-reads.test.ts src/packaging/trace/trace-store-readers.test.ts
```
