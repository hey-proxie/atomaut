`src/messaging/` has no report left of the two comment rules except in `src/messaging/answers.ts`, `src/messaging/converse.ts`, `src/messaging/listen.ts`, and the ignore list holds none for its other files.

Acceptance:
```bash
set -euo pipefail
npx eslint src/messaging
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["src/messaging/answers.ts", "src/messaging/converse.ts", "src/messaging/listen.ts"]; const left = Object.keys(d).filter((f) => f.startsWith("src/messaging/") && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging
```
