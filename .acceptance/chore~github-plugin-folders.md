Most files that sat loose in `plugins/github` are in folders by module, such as pulls, reviews, checks, stack and merge-flow. A move and nothing else: contents change only where they name a path or work one out from their own place. The files that both servers start by path stay where they are.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts plugins/github src/plugins src/packaging/project-vocabulary.test.ts
```
