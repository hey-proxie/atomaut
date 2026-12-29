The seven files of `src/board/` over 300 lines are split by what they do, and each keeps its path and its published names. The code is moved, not rewritten: what is new is `forgetProjectRefusal`, which resets the refusal now kept in a module of its own. One type nothing used is deleted. No folder that holds the new modules has more than 20 code files directly in it. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
test -z "$(find src/board src/board-data src/board-document src/board-report src/board-snapshot -name '*.ts' ! -name '*.test*' -exec wc -l {} + | awk '$2 != "total" && $1 > 300')"
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/board/board-report-smoke.test.ts src/packaging/board/board-liveness.test.ts src/packaging/board/board-summary-check.test.ts src/packaging/board-snapshot/board-snapshot.test.ts src/packaging/documentation/published-names.test.ts
```
