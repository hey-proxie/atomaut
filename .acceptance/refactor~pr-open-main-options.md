`main` of `pr-open` takes one object, `{ argv, dependencies }`, in place of two arguments in order. What the command reads, checks, sends and prints does not change.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/pulls/pr-open.test.ts src/packaging/pr-open/pr-open-region.test.ts src/packaging/documentation/published-names.test.ts src/specs/acceptance-file.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts
if grep -n 'eslint-disable' src/pulls/pr-open.ts; then exit 1; fi
```
