`@hey-proxie/clean-code-lint` is the version that brings the basic rules, one style for imports and numbers, and the new `package.json` rules. The new rules that the tree still breaks are named in `lint-rules-to-adopt.json`, `max-lines` stays at 500 lines, and a rule can be added to that list only in a change that upgrades the package.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/ratchets/lint-rules-to-adopt.e2e.test.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```
