Files of `src/plugins` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. This is the first of two: the folder is under the limit only after the second. Files found by path stay: `plugins/linear/index.ts` (the manifest's entry), `connectors.ts` (it reads the `package.json` beside it) and `registry.ts` (it works out the checkout's root from its own place). `check-child.ts` and `program-thread-worker.ts` are started by the files beside them, and move with them. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/plugins/activation/activate-host.test.ts src/plugins/activation/host-exposure.test.ts src/plugins/activation/loader.test.ts src/plugins/contract-compatibility/code-host-answers.test.ts src/plugins/contract-compatibility/tracker-answers.test.ts src/plugins/contract-compatibility/version.test.ts src/plugins/handed-to-plugins/publishing-helpers-reach.test.ts src/plugins/handed-to-plugins/reviewing-helpers.test.ts src/plugins/programs/program-thread.test.ts src/plugins/programs/real-seams.test.ts src/plugins/programs/service-manager-under-tests.test.ts
```
