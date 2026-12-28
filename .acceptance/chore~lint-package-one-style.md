`@hey-proxie/clean-code-lint` is the version that brings the basic rules, one style for imports and numbers, and the new `package.json` rules. The new rules that the tree already passes are on, and those it still breaks are off and named in `lint-rules-to-adopt.json`, `max-lines` stays at 500 lines, and the tests let a rule be added to that list only in a change that also upgrades the package. They do not look at which rule it is.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/ratchets/lint-rules-to-adopt.e2e.test.ts src/packaging/ci-workflow/ci-lint-job.test.ts
```
