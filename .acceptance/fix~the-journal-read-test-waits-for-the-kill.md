The test of a journal read past its limit waits, for at most 5 s, until each killed `journalctl` has ended, and still fails when one is left running.

Acceptance:
```bash
set -euo pipefail
npx eslint src/monitoring/own-journal
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal/own-journal.test.ts
```
