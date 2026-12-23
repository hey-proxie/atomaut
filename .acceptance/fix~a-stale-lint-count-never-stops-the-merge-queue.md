A count in `eslint-suppressions.json` that is too high no longer fails the `lint` job of the merge queue, of a push to main, or of a pull request that does not change its file. The pull request that changes the file still takes it off the list, and a new report still fails everywhere.

Acceptance:
```bash
set -euo pipefail
npx eslint src/ci-lint-job.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ci-lint-job.test.ts src/ci-job-limits.test.ts src/ci-suite-shards.test.ts
```
