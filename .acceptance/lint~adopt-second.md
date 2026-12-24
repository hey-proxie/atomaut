20 more rules leave `lint-rules-to-adopt.json`, because the tree no longer breaks them. Nothing a person sees changes, and `eslint-suppressions.json` stays empty. One line keeps the old form, with its reason: the hash in the marker of a shared-failure row, which rows on the tracker already carry.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
npm run lint
pnpm exec tsc --noEmit -p tsconfig.json
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/lint-rules-to-adopt.test.ts plugins/telegram/send.test.ts plugins/voice/checks.test.ts plugins/voice/enrol.test.ts plugins/voice/send.test.ts src/messaging/classify.test.ts src/ci-failure-class src/pulls src/trace/store src/work-gate/causes
test "$(tr -d '[:space:]' < eslint-suppressions.json)" = '{}'
# A rule this takes off the list now fails the lint.
printf 'export function copyOf(names: string[]): string[] {\n  return names.slice();\n}\n' > src/lint-probe.ts
npx eslint src/lint-probe.ts > probe.txt && status=0 || status=$?
rm src/lint-probe.ts
test "$status" = 1 && grep -q 'unicorn/prefer-spread' probe.txt && rm probe.txt
```
