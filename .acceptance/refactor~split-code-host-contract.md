`src/plugins/contracts/code-host.types.ts` is 32 lines instead of 500: `CodeHost` extends six ports by topic, each in a file of `src/plugins/contracts/code-host/`, and every importer names the file its type is in. Only types move, and nothing that runs changes. What is new besides are the ports' own declarations and one alias, `OnNoAnswer`, for a type a function wrote out in its signature. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node scripts/lint-types.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts plugins/github/conformance.test.ts src/plugins/boundary.test.ts src/plugins/real-seams.test.ts src/plugins/fakes/code-host.test.ts
```
