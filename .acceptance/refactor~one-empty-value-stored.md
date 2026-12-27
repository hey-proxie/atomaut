Stored records say "nothing" in one way in the code: the trace store, the messaging ledger, the memo of CI runs, row claims and the readings. What is on disk is written as before, and older lines are read as before. The shadow run of the org-side tree-wide guards, which nothing called, is gone.

Acceptance:

```bash
set -euo pipefail
if grep -rnE 'eslint-disable.*ts-no-null-and-undefined' src/trace src/messaging src/lib src/readings src/row-claim src/claims src/work-gate src/board-document src/packaging; then exit 1; fi
if grep -rnE 'shadowGuardsVerdict|isOutsideGuardsOn|guardSweepJobOf' src plugins scripts; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/trace/store src/trace/waterfall src/messaging/ledger src/messaging/inbound src/lib/versions src/row-claim src/plugins/built-in.test.ts
```
