Files of `plugins/github/rows` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. Only tests and their helpers move, and no program file. The rule `max-files-per-directory` counts `*.test.support.ts` files as code, and that is what took this folder over 20. `sweep-drive.test.support.ts` moves with them, because only these tests use it. `pipeline-lane-authorship.test.support.ts` works out the folder of a fixture project from its own place, so that path is one level deeper now. Its tests failed until it was. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/github/rows/arm-refusals/arm-refuses-an-ejected-pr-process.test.ts plugins/github/rows/arm-refusals/arm-refuses-open-blocker-process.test.ts plugins/github/rows/arm-refusals/cross-repository-red-refusal-process.test.ts plugins/github/rows/arm-refusals/pipeline-lane-authorship-process.test.ts
```
