Deletes six commands nothing ran (`board:settle`, `queue:table`, `wakes:per-row`, `hand-fix-ledger`, `headless-pilot`, `org-retro`) and the code only they used. What live code took from them moved to `src/pr-open/reason-references.ts` and `src/decisions/trend-verdict.ts`. The first command runs the tests of the code beside them; the last lines fail if a command or a deleted module comes back.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/pr-open src/pulls/pr-open.test.ts src/decisions/trend-verdict.test.ts src/readings/wakes-per-row.test.ts src/readings/dora-channels.test.ts src/packaging/dora src/packaging/pr-state src/packaging/row-state/settle-closed-status.test.ts src/packaging/acceptance-commands/closure-requirements.test.ts src/untiered-ready-rows.test.ts src/specs/spec-lint.test.ts
for f in src/org-retro.ts src/queue/queue-table.ts src/settle-closed-rows.ts src/failures/hand-fix-ledger.ts src/pr-open/hand-fix-declaration.ts src/trace/headless-pilot src/claims/idle-claimant.ts; do test ! -e "$f"; done
for c in board:settle queue:table wakes:per-row hand-fix-ledger headless-pilot org-retro; do if grep -q "\"$c\":" src/commands.ts; then echo "$c is back"; exit 1; fi; done
```
