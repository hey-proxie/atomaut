The files about claims are in `src/claims/`, none is left in the flat `src/`, and nothing they do changes.

Acceptance:
```bash
set -euo pipefail
test -z "$(git ls-files 'src/claim-*.ts' 'src/idle-claim*.ts' 'src/session-claim*.ts' | grep -vE '^src/[^/]+/' || true)"
test "$(git ls-files 'src/claims/*.ts' | wc -l)" -eq 19
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/claims src/packaging/closed-row-ends-instance.test.ts
```
