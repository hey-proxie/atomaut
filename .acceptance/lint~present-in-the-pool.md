In the tests of the pool (`src/ticket-mode/pool*`), 355 calls of `present(value, "what it is")` say which value the test expects, where a non-null mark (`!`) said nothing. A missing value fails the test with "expected <what>, and there is none". `pool-fixture.ts` gains `hasEntry`, and `pool-wait-wake-log.test.ts` asks it whether a dismissed card is gone. The program does not change, and no test is added to, removed from or renamed in the files that existed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/waits/pool-wait-wake-log.test.ts src/ticket-mode/pool/waits/pool-wait.test.ts
```
