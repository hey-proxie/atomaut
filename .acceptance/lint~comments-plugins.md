`src/plugins/` has no report left of the two comment rules except in `src/plugins/contracts/tracker.ts`, `src/plugins/fakes/tracker.ts`, `src/plugins/manifest.ts`, `src/plugins/policy.ts`, `src/plugins/reviewing-helpers.ts`, and the ignore list holds none for its other files.

Acceptance:
```bash
set -euo pipefail
npx eslint src/plugins
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["src/plugins/contracts/tracker.ts", "src/plugins/fakes/tracker.ts", "src/plugins/manifest.ts", "src/plugins/policy.ts", "src/plugins/reviewing-helpers.ts"]; const left = Object.keys(d).filter((f) => f.startsWith("src/plugins/") && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins
```
