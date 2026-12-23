The packaging folder: long functions and long test bodies are split into named steps, and the longest test files into files of their own, with no change in behaviour; the ignore list no longer holds what that cleared.

Acceptance:
```bash
set -euo pipefail
npx eslint src/packaging
pnpm exec tsc --noEmit -p .
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging src/remedies-say-pnpm.test.ts
```
