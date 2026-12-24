The modules that check and file rows, and the ones that read the board, are split into files under 500 lines and short functions, with no change in behaviour, and the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint src/row-file src/board-document src/board-truth-audit src/board-report src/board-data src/board-snapshot src/dora
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/row-file src/packaging/row-file src/board- src/packaging/board-snapshot src/dora
```
