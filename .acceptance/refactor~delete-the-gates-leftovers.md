Deletes the code only the work gate used that was left in files that stay, and the readers of files only the gate wrote. The first command runs the tests of the code beside it: the claim, the retro, the rows contract, `host:check`'s version notes, the verify stamp and the flag command. The last line fails if one of the deleted modules comes back.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-port/ticket-port.test.ts src/packaging/row-claim-reads src/packaging/org-retro src/packaging/tool-version src/packaging/verify-stamp src/packaging/pr-open src/packaging/machinery-canary src/packaging/pr-state/red-pr-one-decider.test.ts src/packaging/work-gate-reads
for f in src/ticks/repeating-lines.ts src/failures/class-repeat.ts src/board/board-truth-audit.ts src/flags/flag-switch-ledger.ts src/work-gate/reads/read-memo-and-exit/read-memo.ts src/gh/gh-conditional.ts; do test ! -e "$f"; done
```
