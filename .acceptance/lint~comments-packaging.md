`src/packaging/` have no report left of the two comment rules except in `src/packaging/live-default-seams.test.ts`, and the ignore list holds none for their other files.

Acceptance:
```bash
set -euo pipefail
npx eslint src/packaging
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["src/packaging/live-default-seams.test.ts"]; const areas = ["src/packaging/"]; const left = Object.keys(d).filter((f) => areas.some((a) => f.startsWith(a)) && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/project-vocabulary.test.ts src/packaging/machinery-canary.test.ts src/packaging/machinery-canary-declaration.test.ts src/packaging/worktree-owner.test.ts
```
