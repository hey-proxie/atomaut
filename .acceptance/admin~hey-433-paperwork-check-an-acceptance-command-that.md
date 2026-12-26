The paperwork check (the board, `atomaut paperwork` and the Stop hook) now names each `*.test.ts` or `*.test.tsx` file an acceptance command names by a whole repo-relative path that is not in the tree at the head. Paths that are globs, hold a variable, start with `/`, follow a `cd`, or are relative to another folder are not judged.

Acceptance:
```bash
set -euo pipefail
npm run typecheck
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/paperwork/misses.test.ts src/ticket-mode/paperwork/read.test.ts src/ticket-mode/paperwork/gate.test.ts
```
