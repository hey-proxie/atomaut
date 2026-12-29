Sixteen files over 300 lines in `src/lib`, `src/packaging`, `src/plugins` and `scripts/rstest` are split by what they do, and each keeps its path and its exported names. The code is moved, not rewritten, with one exception: the observer of `walk-scope.ts` hands its state to the functions that record a read, which used to share it as a constant of the file. What is new besides are the lines that put the parts together, and the paths in guards that name a file, one of which names the folder `src/plugins/contracts/code-host-rows/` now. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/github/conformance.test.ts src/agent-tool-update/host-seams.test.ts src/lib/blank-comments.test.ts src/lib/source-reading/blank-comments-callers.test.ts src/lib/source-reading/blank-comments-gh-readers.test.ts src/lib/versions/tool-version-agreement-findings.test.ts src/lib/versions/tool-version-agreement-installed.test.ts src/packaging/bootstrap-copies/bootstrap-copies-match-toolchain.test.ts src/packaging/gh-calls/gh-call-inventory.test.ts src/packaging/live-default-seams/live-default-seams.test.ts src/packaging/seat-orders/needs-chairman-writers.test.ts src/packaging/tool-version/tool-version-agreement-unreadable.test.ts src/packaging/tool-version/tool-version-agreement.test.ts src/plugins/boundary.test.ts src/plugins/fakes/code-host.test.ts src/plugins/real-seams.test.ts
```
