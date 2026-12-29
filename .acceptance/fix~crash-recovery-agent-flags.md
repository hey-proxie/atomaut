The recovery after a crash builds a one-shot agent's flags with `agentArguments`, the function's present name. The three modules it imports by path are typed as those modules themselves, so a renamed member no longer compiles, and a module that was not imported is refused by name. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/crash-recover.test.ts
```
