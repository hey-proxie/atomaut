The fakes of the rows, the code host and the tracker, the tracker's conformance checks and the tracker contract are split by topic, and each original keeps its path. The code is moved, not rewritten: what is new are the functions and lists that put the parts together (`mergeQueueOperations`, two `testControlsOf`, `READ_CHECKS` and `CHANGE_CHECKS`), and the tracker contract's ports, which `TicketSource` extends. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
test -z "$(wc -l src/plugins/fakes/code-host-rows.ts src/plugins/fakes/code-host.ts src/plugins/fakes/tracker.ts src/plugins/conformance/tracker.ts src/plugins/contracts/tracker.types.ts src/plugins/fakes/code-host/*.ts src/plugins/fakes/code-host-rows/*.ts src/plugins/fakes/tickets/*.ts src/plugins/conformance/tracker/*.ts src/plugins/contracts/tracker/*.ts | awk '$2 != "total" && $1 > 300')"
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/plugins/fakes/code-host.test.ts src/plugins/boundary.test.ts src/packaging/project-vocabulary.test.ts src/plugins/fakes/tracker.test.ts src/ticket-mode/fault-injection/fault-tracker.test.ts plugins/linear/conformance.test.ts plugins/github-issues/conformance.test.ts
```
