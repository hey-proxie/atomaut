`atomaut break-check` gives each copy the checkout's history and its `origin/main`, borrowed through git's alternates file, so a test that judges a change against its base runs in the copy instead of being left out as failing with no fault.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/copies/copy-repository.e2e.test.ts src/break-check/copies/copy-repository-sandbox.e2e.test.ts src/break-check/one-run/isolation.test.ts
```
