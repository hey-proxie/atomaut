`plugins/` have no report left of the two comment rules except in `plugins/atomic-reviewer/index.test.ts`, `plugins/atomic-reviewer/port.ts`, `plugins/github/app-token.ts`, and the ignore list holds none for their other files.

Acceptance:
```bash
set -euo pipefail
npx eslint plugins
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["plugins/atomic-reviewer/index.test.ts", "plugins/atomic-reviewer/port.ts", "plugins/github/app-token.ts"]; const areas = ["plugins/"]; const left = Object.keys(d).filter((f) => areas.some((a) => f.startsWith(a)) && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
npx rstest run --config scripts/rstest/rstest.config.ts plugins
```
