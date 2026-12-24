3 more rules leave `lint-rules-to-adopt.json`, because the tree no longer breaks them: `prefer-global-this`, `consistent-existence-index-check` and `prefer-response-static-json`. Nothing a person sees changes, and no report is suppressed or recorded.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
npm run lint
pnpm exec tsc --noEmit -p tsconfig.json
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts plugins/linear src/accounts src/row-claim src/specs
test "$(tr -d '[:space:]' < eslint-suppressions.json)" = '{}'
# A rule this takes off the list now fails the lint.
printf 'export function hasDot(name: string): boolean {\n  const at = name.indexOf(".", 1);\n  return at >= 0;\n}\n' > src/lint-probe.ts
npx eslint src/lint-probe.ts > probe.txt && status=0 || status=$?
rm src/lint-probe.ts
test "$status" = 1 && grep -q 'unicorn/consistent-existence-index-check' probe.txt && rm probe.txt
```
