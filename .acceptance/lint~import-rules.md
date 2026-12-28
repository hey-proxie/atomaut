`no-duplicate-imports` and `@typescript-eslint/consistent-type-imports` leave `lint-rules-to-adopt.json`, and the tree has no report of them. Nothing is meant to behave differently.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts
```
