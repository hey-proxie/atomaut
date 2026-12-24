Most files that sat loose in `src` are in folders by module, such as board, pulls, queue, routes and sessions. A move and nothing else: contents change only where they name a path or work one out from their own place. What installed units start by path stays where it is, and so do the org and rows files.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/board src/outside src/readings src/test-host src/trunk src/project src/queue src/suite-slots src/flags src/failures src/packaging/project-vocabulary.test.ts
```
