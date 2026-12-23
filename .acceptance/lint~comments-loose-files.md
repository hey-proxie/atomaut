The files directly in `src/` have no report left of the two comment rules except in `src/crash-recover.ts`, `src/org-health.ts`, `src/route-guard.ts`, `src/run-eval.ts`, `src/suite-slots.ts`, `src/update-tool.ts`, and the ignore list holds none for the others. `docs/cause-profiles.md` keeps the reasons for the models and efforts that `src/cause-declaration.ts` declares.

Acceptance:
```bash
set -euo pipefail
npx eslint src/*.ts
test -s docs/cause-profiles.md
node -e 'const d = require("./eslint-suppressions.json"); const rules = ["clean-code-book/ai-no-inline-comments", "clean-code-book/jsdoc-names-every-parameter"]; const held = ["src/crash-recover.ts", "src/org-health.ts", "src/route-guard.ts", "src/run-eval.ts", "src/suite-slots.ts", "src/update-tool.ts"]; const left = Object.keys(d).filter((f) => /^src\/[^/]+$/.test(f) && !held.includes(f) && rules.some((r) => d[f][r])); if (left.length) { console.error(left); process.exit(1); }'
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/project-vocabulary.test.ts src/remedies-say-pnpm.test.ts src/ci-lint-job.test.ts src/trunk-red.test.ts
```
