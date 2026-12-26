The helpers of `src/lib` about text, values, processes, state files and test runs are in folders of those names, each with its tests. Nothing a command does changes, and no test title is gone.

Acceptance:
```bash
set -euo pipefail
for f in text values processes state-files test-runs; do [ "$(ls "src/lib/$f" | grep -vc '\.types\.ts$')" -le 20 ]; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/values/json-schema-check.test.ts src/lib/processes/stop-child.test.ts src/lib/processes/session-bus.test.ts src/lib/state-files/set-aside.test.ts src/lib/test-runs/check-stamp.test.ts src/lib/test-runs/needs-program.test.ts src/lib/test-runs/copied-repository-fixture.test.ts src/lib/test-runs/playwright-browsers-path.test.ts src/messaging/replies/reply-cli.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts
```
