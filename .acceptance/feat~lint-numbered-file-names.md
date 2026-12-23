The vendored lint plugin has `no-number-series-paths`, so a new file or directory that is a numbered piece (`gh-ledger-m2.ts`, `part3/`) fails the lint, and no file of the tree does.

Acceptance:
```bash
set -euo pipefail
pnpm install --frozen-lockfile
test -f vendor/eslint-plugin-clean-code-book-0.0.0-main.89dc679.tgz
test ! -e vendor/eslint-plugin-clean-code-book-0.0.0-main.5e93434.tgz
# A numbered piece is refused.
trap 'rm -f src/lint-probe-m2.ts' EXIT
printf 'export const answer = 42;\n' > src/lint-probe-m2.ts
npx eslint src/lint-probe-m2.ts > /tmp/lint-probe.txt && exit 1
grep -q 'clean-code-book/no-number-series-paths' /tmp/lint-probe.txt
rm -f src/lint-probe-m2.ts
# The tree has none, and none is suppressed.
! grep -q 'no-number-series-paths' eslint-suppressions.json
npm run lint
node --test src/ci-lint-job.test.ts src/packaging/work-gate-split-overlap.test.ts
```
