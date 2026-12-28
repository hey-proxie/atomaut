A test that checks a suite slot was given up allows its lock half a second to go, and fails when the lock is still there after that. A lock that goes sooner counts as given up.

Acceptance:

```bash
set -euo pipefail
! git grep -n 'assert.equal(lockedSlots(' -- 'src/**/*.test.ts'
npx rstest run --config scripts/rstest/rstest.config.ts src/break-check/break-check-host-slots.e2e.test.ts src/packaging/suite-slots/suite-slot-release.e2e.test.ts
```
