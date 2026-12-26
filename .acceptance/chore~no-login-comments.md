No file declares `no-token:` or describes a command in a comment, and the lint refuses both.

Acceptance:

```bash
set -euo pipefail
if git grep -nE '^[[:space:]]*(//|/?[*]+)[[:space:]]*(no-token|command):' -- '*.ts' '*.tsx'; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/comments-as-data-refused.test.ts src/gh-ledger/settle-points.test.ts src/ticket-mode/queue-store/operator-runs.test.ts src/packaging/arm-pr/arm-pr-labels-live.test.ts src/packaging/branch-inventory.test.ts
pnpm exec eslint src/gh-ledger src/packaging/branch-inventory.test.ts scripts/slow-core
```
