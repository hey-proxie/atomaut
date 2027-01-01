`node scripts/trials/merge-batch.ts measure` prints what the merge queue costs today: how long approved pull requests waited, from the board's stored days, and the runner minutes of the newest merge groups. It only reads. Nothing that ships imports it.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/merge-batch/measure.test.ts src/merge-batch/merge-batch-command.test.ts src/merge-batch/isolation.test.ts src/ticket-port/ticket-port.test.ts
```
