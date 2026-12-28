The host test of memory leases waits for a quiet disk before each lease it expects to get. The `host-tests (memory)` job runs it on the pull request.

Acceptance:

```bash
set -euo pipefail
test "$(grep -c 'await waitForQuiet(' src/ticket-mode/jobserver/memory-replay.host.test.ts)" = 2
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-tests/wait-for-quiet.e2e.test.ts
```
