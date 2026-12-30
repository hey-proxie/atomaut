`desk.ts`, which gives each command its cores and memory, is split by responsibility and keeps its path. `Desk` keeps its public methods. The code is moved, not rewritten, except where this list says so. The leases, and those who wait, were fields that every method could write. Each has one owner now, and the other parts go through it. A lease that ends is told to the parked leases by a callback, in the order it was before. A sweep still changes the leases twice without telling anyone of a change, as before: that is what `LeaseBook.swept` is for. No test moved: each drives the whole desk through its public methods. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/desk-called-back.test.ts src/ticket-mode/jobserver/desk-elastic.test.ts src/ticket-mode/jobserver/desk-gives-way.test.ts src/ticket-mode/jobserver/desk-idle-cores.test.ts src/ticket-mode/jobserver/desk-learnt-cores.test.ts src/ticket-mode/jobserver/desk-learnt.test.ts src/ticket-mode/jobserver/desk-leases.test.ts src/ticket-mode/jobserver/desk-memory.test.ts src/ticket-mode/jobserver/desk-resumed.test.ts src/ticket-mode/jobserver/desk-suites-resumed.test.ts src/ticket-mode/jobserver/desk-suites.test.ts src/ticket-mode/jobserver/desk-turns-lowered.test.ts src/ticket-mode/jobserver/desk-wide.test.ts src/ticket-mode/jobserver/desk.test.ts
```
