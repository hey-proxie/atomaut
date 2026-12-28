No comment turns a lint rule off, in either lint run, and a comment that hides a report of ESLint or TypeScript fails the lint.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/comments-as-data-refused.test.ts src/packaging/ci-workflow/ci-lint-job.test.ts
grep -q 'noInlineConfig: true' eslint.config.ts
grep -q 'noInlineConfig: true' eslint.types.config.ts
```
