The in-memory fakes of `src/plugins/fakes` are in folders by what they stand in for: `pulls`, `checks`, `reports`, `repository`, `rows`, `messages` and `tickets`. The fakes most tests import (`code-host.ts`, `code-host-rows.ts`, `tracker.ts`, `dependencies.ts`, `reviewer.ts`) stay where they are. No fake changes its name or what it does, and no test title is gone or new.

Acceptance:
```bash
set -euo pipefail
for d in src/plugins/fakes src/plugins/fakes/*/; do [ "$(ls -p "$d" | grep -v / | grep -vc '\.types\.ts$')" -le 20 ]; done
test -f src/plugins/fakes/code-host.ts
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/fakes/ src/packaging/pr-state/red-pr-one-decider.test.ts src/packaging/project-vocabulary.test.ts src/packaging/selection-bench/selection-funnels.test.ts
```
