Most files that sat loose in `src/ticket-mode` are in folders by module, such as pool-start, board-routes and claude-account; 20 code files stay at the top. A move and nothing else: contents change only where they name a path, work one out from their own place, or list their own folder (`pr-state-machine.test.ts` leaves the test files now beside it out).

Acceptance:
```bash
set -euo pipefail
test "$(git ls-files 'src/ticket-mode/*.ts' | grep -E '^src/ticket-mode/[^/]+$' | grep -vcE '\.(test|types)\.ts$')" -eq 20
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-start src/ticket-mode/pool-merge-queue src/ticket-mode/pr-state-machine src/ticket-mode/instance-health src/ticket-mode/page-reads src/packaging/project-vocabulary.test.ts
```
