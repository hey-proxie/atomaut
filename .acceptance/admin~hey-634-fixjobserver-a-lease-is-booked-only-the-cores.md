A lease is booked only the cores it has said it needs until it is seen to use more, and a command that moved itself to a new scope is measured (HEY-634). The real-Linux proof is `stated-least.host.e2e.test.ts`, which needs at least 8 CPUs.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-loans.test.ts src/ticket-mode/jobserver/budget-command-hold.test.ts src/break-check/held-cores-lent.test.ts
```
