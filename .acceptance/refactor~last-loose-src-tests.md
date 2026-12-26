Of the tests in `src/` itself, those named after no module of `src/` are in folders of `src/packaging` named after what they are about, but for five guards over the whole tree and one support file. `src/packaging/host-units` is under 20 files. No test title is gone.

Acceptance:
```bash
set -euo pipefail
[ ! -e src/release-consumer-check.test.ts ] && [ -f src/packaging/release/release-consumer-check.test.ts ]
[ "$(ls src/packaging/host-units | grep -vc '\.types\.ts$')" -le 20 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/release/release-consumer-check.test.ts src/packaging/worker-profile/worker-profile-headless.test.ts src/packaging/work-gate/host-drift-and-history-population.test.ts src/packaging/unit-programs/compile-cache-under-home.test.ts
```
