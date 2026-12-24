The files of `src/install` that sat loose are in folders by module. A move and nothing else: contents change only where they name a path. `install.sh` and the units start `shell-command-cli.ts` and `update-units.ts` by path, so those two stay where they are.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/install src/packaging/project-vocabulary.test.ts src/remedies-say-pnpm.test.ts
```
