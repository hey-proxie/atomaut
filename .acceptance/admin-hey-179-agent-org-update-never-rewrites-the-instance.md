# HEY-179: the update that moves `current` writes the new release's units, and keeps each unit's PATH and GH_CONFIG_DIR

The update runs the unit migration as a program of `<tool>/current` (`src/install/update-units.ts`), so a unit a release changes is rewritten and loaded again in the same update. A rewrite keeps the unit's own `PATH` and `GH_CONFIG_DIR` (`src/install/unit-environment.ts`), so an update run from a shell with another environment rewrites and restarts nothing.

The new suites (`update-units`, `unit-environment`, `tool-migrate-environment`) run in CI; the acceptance job refuses a test that reaches `declaredGhAccount` through `unitFor` without a `no-token` line, which this tree's lint refuses in a new file.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/tool-migrate-launchd.test.ts src/install/update.test.ts src/install/update-safety.test.ts
test -z "$(grep -n "does not rewrite their plists" docs/guide/services.md)"
```
