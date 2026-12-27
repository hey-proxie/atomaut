The shadow window is gone: no command, service, timer or source file of it is left, and the tool still installs and checks its other services as before.

Acceptance:

```bash
set -euo pipefail
if git ls-files | grep -E '^(src|host)/.*shadow-(window|gate|reads)'; then exit 1; fi
if git grep -n 'shadow-window' -- src/commands.ts src/host-units host; then exit 1; fi
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-project/host-project-paths.test.ts src/packaging/host-units src/packaging/unit-programs src/packaging/host-state-directory src/packaging/shadow-state-directory src/packaging/source-guards/service-manager-callers.test.ts src/host-units/socket-handover.test.ts src/host-units/unit-removal.test.ts src/no-loader.test.ts
```
