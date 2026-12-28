In the tests outside `src/ticket-mode`, 687 calls of `present(value, "what it is")` say which value the test expects, where a non-null mark (`!`) said nothing. A missing value fails the test with "expected <what>, and there is none". Three test files change in more than the mark: `socket-handover.test.ts`, `tool-copy-git.e2e.test.ts` and `held-cores.test.ts`. The program does not change, and no test is added to, removed from or renamed in the files that existed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/lib/present.test.ts src/host-units/socket-handover.test.ts src/install/tool-copy/tool-copy-git.e2e.test.ts src/break-check/held-cores.test.ts
```
