The installed tool (`pnpm install --prod`) has `typescript`, so `ticket:paperwork` starts there. Every package that a file of `src/` or `plugins/` imports as it runs is a dependency the installed tool has, test files and `src/test-host/` aside. A check that crashed gives its error as the reason, not Node's version line.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/installed-packages.test.ts src/ticket-mode/paperwork/read.test.ts src/packaging/installed-layout.test.ts src/packaging/copied-tool-fixture.test.ts
```
