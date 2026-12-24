The files of `plugins/github/rows` that sat loose are in folders by module: pulls, gate, classes, row-lifecycle, rules, reports and pool-probes. A move and nothing else: contents change only where they name a path, and the guards that listed the folder now look inside its folders.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts plugins/github src/packaging/no-search-reads.test.ts src/packaging/settle-closed-status.test.ts src/packaging/project-vocabulary.test.ts
```
