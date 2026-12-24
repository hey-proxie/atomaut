A box the control plane's daily freeze (or another check) listed was shown as "off the fleet's build", with converging as the remedy, though its build was the fleet's: the signal dropped the record's own `check` and `reason`. The signal now says which check failed and why, and names converging only when the build sweep listed the box.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/fleet-boxes/
```
