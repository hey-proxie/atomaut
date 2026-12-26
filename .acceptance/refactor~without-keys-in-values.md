`without-keys`, the last loose helper `src/lib` had over its limit of 20 files, is in `src/lib/values` with its test. Nothing a command does changes, and no test title is gone or new.

Acceptance:
```bash
set -euo pipefail
[ "$(ls -p src/lib | grep -v / | grep -vc '\.types\.ts$')" -le 20 ]
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/values/without-keys.test.ts src/ticket-mode/pr-state-machine/pr-state-machine.test.ts
```
