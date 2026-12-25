`check_in` lists every approved pull request that is neither armed nor in the merge queue, and every approved one whose head has had no check run for over 5 minutes. `pr` says when the queue last took a pull request out, why, which jobs failed in that run, and whether that run built an older head. The tests read recorded GitHub answers about #2777.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts plugins/github/pulls/unqueued src/packaging/unqueued-check-in.test.ts src/ticket-mode/pull-routes src/mcp/pull-tools.test.ts src/mcp/check-in src/ticket-mode/pool-merge-queue/watch-removals.test.ts
```
