`src/ticket-mode/` has no report left of the two comment rules except in `pool-base-merge.test.ts`, `pool-prepare.ts`, `pool-resume.ts`, `pool-ticket-text.ts`, `pool-tracker.ts`, `providers.ts`, `read-routes.ts`, `reviewer-gate/review-links.ts`, `reviewer-port.ts`, `settings-view.ts`, `ui-server.ts`, and the ignore list holds none for its other files.

Acceptance:
```bash
set -euo pipefail
npx eslint src/ticket-mode
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["src/ticket-mode/pool-base-merge.test.ts", "src/ticket-mode/pool-prepare.ts", "src/ticket-mode/pool-resume.ts", "src/ticket-mode/pool-ticket-text.ts", "src/ticket-mode/pool-tracker.ts", "src/ticket-mode/providers.ts", "src/ticket-mode/read-routes.ts", "src/ticket-mode/reviewer-gate/review-links.ts", "src/ticket-mode/reviewer-port.ts", "src/ticket-mode/settings-view.ts", "src/ticket-mode/ui-server.ts"]; const left = Object.keys(d).filter((f) => f.startsWith("src/ticket-mode/") && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/project-vocabulary.test.ts src/remedies-say-pnpm.test.ts src/ticket-mode/config-schema.test.ts
```
