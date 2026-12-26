`atomaut budget run` gives one core to a command it knows runs one process at a time (`python -m unittest`, `node --test --test-concurrency=1`, `pnpm install`, `tsc`), read through its wrappers, unless `--jobs`, `--min-jobs`, `--single` or `--elastic` is given. `--single` is one core also without `--memory`, `budget --help` prints the usage, and the worker brief says to pass `--single`.

Acceptance:
```bash
set -euo pipefail
node src/bin.ts budget --help
node src/bin.ts budget run --help
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/one-process.test.ts src/ticket-mode/jobserver/budget-one-process.test.ts src/ticket-mode/jobserver/budget-command.test.ts src/ticket-mode/jobserver/desk.test.ts src/ticket-mode/brief-text/brief-common-shell.test.ts src/remedies-say-pnpm.test.ts
```
