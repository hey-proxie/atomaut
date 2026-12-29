`@typescript-eslint/no-non-null-assertion` is on: it is gone from `lint-rules-to-adopt.json` and `docs/lint-burndown.md`. The last marks (`!`), in the page's tests, the scripts and a few tests of the core, are answered, most with `present(value, "what it is")`. `check-readiness.ts` and `review-eval.ts` stop with an error that says what is missing. No test is added, removed or renamed.

Acceptance:

```bash
set -euo pipefail
! grep -q 'no-non-null-assertion' lint-rules-to-adopt.json
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
```
