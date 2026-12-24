31 rules leave `lint-rules-to-adopt.json`, because the tree no longer breaks them. Nothing a person sees changes, and no report is suppressed or recorded.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
npm run lint
pnpm exec tsc --noEmit -p tsconfig.json
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts src/claims src/tick-snapshot src/ticket-mode/generated-files src/monitoring/own-journal
test "$(tr -d '[:space:]' < eslint-suppressions.json)" = '{}'
# A rule this takes off the list now fails the lint.
printf 'export function lastBlank(lines: string[]): string | undefined {\n  return [...lines].reverse().find((line) => line === "");\n}\n' > src/lint-probe.ts
npx eslint src/lint-probe.ts > probe.txt && status=0 || status=$?
rm src/lint-probe.ts
test "$status" = 1 && grep -q 'unicorn/prefer-array-last-methods' probe.txt && rm probe.txt
```
