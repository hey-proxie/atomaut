A write GitHub refuses for a rate limit fails, says it was not sent and when to run it again, and nothing is kept to be sent later.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/gh-ledger/wrapper-refused-writes.e2e.test.ts src/pulls/pr-open.test.ts plugins/github/app-token.test.ts plugins/github/checks/doctor-gh.test.ts
```
