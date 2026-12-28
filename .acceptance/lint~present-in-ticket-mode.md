In the rest of the tests in `src/ticket-mode`, 866 calls of `present(value, "what it is")` say which value the test expects, where a non-null mark (`!`) said nothing. A missing value fails the test with "expected <what>, and there is none". Four test files read the user id with `userInfo().uid`. The program does not change, and no test is added to, removed from or renamed in the files that existed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ticket-process/command.test.ts src/ticket-mode/queue/queue-writer-runs.test.ts
```
