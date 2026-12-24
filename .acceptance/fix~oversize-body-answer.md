The event receiver answers 413 to a body over 1 MiB, with its length declared or not, after it has read and dropped the rest. It keeps no more than 1 MiB of a body, and reads no more than 25 MiB: a body over that is refused as before, and its connection may close early.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/event-receiver.test.ts
```
