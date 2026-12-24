The lint takes its rules from `@hey-proxie/clean-code-lint`, vendored in `vendor/` as the plugin was before, because it is not on npm yet. Every rule that was on stays on with the same settings. The rules the tree still breaks are off and named in `lint-rules-to-adopt.json`; a test refuses a rule added to it. `eslint-suppressions.json` stays empty.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
npm run lint
pnpm exec tsc --noEmit -p tsconfig.json
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts src/ci-lint-job.test.ts src/ticket-mode/readme-pages.test.ts
test "$(tr -d '[:space:]' < eslint-suppressions.json)" = '{}'
# A rule that is on from the first day fails the lint.
printf 'export function startedAt(): number {\n  return new Date().getTime();\n}\n' > src/lint-probe.ts
npx eslint src/lint-probe.ts > probe.txt && status=0 || status=$?
rm src/lint-probe.ts
test "$status" = 1 && grep -q 'unicorn/prefer-date-now' probe.txt && rm probe.txt
```
