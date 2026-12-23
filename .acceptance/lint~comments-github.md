`plugins/github/` has no report left of the two comment rules except in `plugins/github/app-token.ts`, `plugins/github/rows/readouts-reads.ts`, and the ignore list holds none for its other files.

Acceptance:
```bash
set -euo pipefail
npx eslint plugins/github
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["plugins/github/app-token.ts", "plugins/github/rows/readouts-reads.ts"]; const left = Object.keys(d).filter((f) => f.startsWith("plugins/github/") && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
npx rstest run --config scripts/rstest/rstest.config.ts plugins/github
```
