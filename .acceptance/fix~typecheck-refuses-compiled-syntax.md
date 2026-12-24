Node runs the tool's TypeScript by removing its types, so an `enum` or a constructor's `private x` stops the program at start, and `npm run typecheck` said nothing about it. The type check now refuses that syntax, and the three places that had it no longer do.

Acceptance:
```bash
set -euo pipefail
npm run typecheck
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/typecheck-refuses-compiled-syntax.test.ts src/packaging/shadow-reads.test.ts src/packaging/verdict-valid-while-patch-unchanged.test.ts src/plugins/fakes/tracker.test.ts src/plugins/fakes/code-host.test.ts
```
