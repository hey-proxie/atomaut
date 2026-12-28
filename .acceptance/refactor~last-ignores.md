No file that runs carries a lint ignore any more, `src/pulls/pr-open.ts` aside, which #3065 changes. A whole number past `Number.MAX_SAFE_INTEGER` is no longer read as an integer, because it is not held exactly.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/values/number-in.test.ts src/lib/values/json-schema-check.test.ts src/ticket-mode/after-merge/sweep.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/jobserver/share-hold.test.ts src/ticket-mode/instance-health/blocking-ledger.test.ts
if git grep -n 'eslint-disable' -- src plugins scripts ':!*.test.ts' ':!src/pulls/pr-open.ts' ':!src/lib/source-reading/blank-comments-fixtures.ts'; then exit 1; fi
```
