A Dependabot pull request that adds no acceptance file is read from its body again, when a project passes the author as text in the third place.

Acceptance:

```bash
set -euo pipefail
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/specs/acceptance-commands.test.ts src/specs/acceptance-file.test.ts src/packaging/documentation/published-names.test.ts src/public-interface.test.ts
```
