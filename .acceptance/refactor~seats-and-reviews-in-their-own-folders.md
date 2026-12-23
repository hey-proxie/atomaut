The files about seats, reviews and the reviewer are in `src/seat/`, `src/review/` and `src/reviewer/`, none is left in the flat `src/`, and nothing they do changes.

Acceptance:
```bash
set -euo pipefail
test -z "$(git ls-files 'src/seat-*.ts' 'src/review-*.ts' 'src/reviewer-*.ts' | grep -vE '^src/[^/]+/' || true)"
test "$(git ls-files 'src/seat/*.ts' | wc -l)" -eq 8
test "$(git ls-files 'src/review/*.ts' | wc -l)" -eq 8
test "$(git ls-files 'src/reviewer/*.ts' | wc -l)" -eq 6
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/seat src/review src/packaging/project-vocabulary.test.ts
```
