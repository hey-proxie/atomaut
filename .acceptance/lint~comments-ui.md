`ui/` have no report left of the two comment rules except in `ui/src/run-detail/run-detail-model.ts`, and the ignore list holds none for their other files.

Acceptance:
```bash
set -euo pipefail
npx eslint ui
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["ui/src/run-detail/run-detail-model.ts"]; const areas = ["ui/"]; const left = Object.keys(d).filter((f) => areas.some((a) => f.startsWith(a)) && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
pnpm --dir ui install --frozen-lockfile
cd ui && pnpm exec rstest run --config rstest.config.ts
```
