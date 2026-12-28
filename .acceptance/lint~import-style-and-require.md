`unicorn/import-style` and `@typescript-eslint/no-require-imports` leave `lint-rules-to-adopt.json`, and the tree has no report of either. A function of `node:path` may be imported by its name (`PATH_BY_NAME` in `eslint.config.ts`), and `src/ticket-mode/memory-folder/preload.ts` alone may use `require` (`INSTALLED_AS_COMMONJS`), because it is installed as CommonJS. The program is meant to behave as before.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/ticket-mode/memory-folder/preload.test.ts
```
