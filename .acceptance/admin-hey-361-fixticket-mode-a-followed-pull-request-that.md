A followed pull request that the merge queue throws out for failed checks is listed with its failed job and first failing test, and queued again once. A run's pull request whose re-arm armed nothing is asked for once more after 10 minutes.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/followed-pulls src/ticket-mode/pool-merge-queue src/ticket-mode/pr-state-machine
```
