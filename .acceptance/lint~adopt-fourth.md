7 more rules leave `lint-rules-to-adopt.json`, because the tree no longer breaks them: `no-unnecessary-string-trim`, `prefer-single-object-destructuring`, `no-array-fill-with-reference-type`, `require-array-join-separator`, `new-for-builtins`, `require-spread-parentheses` and `explicit-length-check`. Nothing a person sees changes, and no report is suppressed or recorded.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
npm run lint
pnpm exec tsc --noEmit -p tsconfig.json
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts src/spec-lint src/messaging/sources src/ticket-mode/pane-screen src/trace/trace-cost.test.ts
test "$(tr -d '[:space:]' < eslint-suppressions.json)" = '{}'
# A rule this takes off the list now fails the lint.
printf 'export function hasNames(names: readonly string[]): boolean {\n  if (names.length) return true;\n  return false;\n}\n' > src/lint-probe.ts
npx eslint src/lint-probe.ts > probe.txt && status=0 || status=$?
rm src/lint-probe.ts
test "$status" = 1 && grep -q 'unicorn/explicit-length-check' probe.txt && rm probe.txt
```
