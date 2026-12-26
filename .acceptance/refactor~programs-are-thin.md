No program under `src/`, `plugins/` or `scripts/` is also a module: one that starts itself exports nothing. A module that starts its own program as a child names the program, and the guards that read a program's source read the module it moved to.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/started-programs/programs-are-thin.test.ts src/plugins/check-child.e2e.test.ts src/failures/class-match.test.ts src/messaging/session-queue.test.ts src/packaging/source-guards/service-manager-callers.test.ts src/packaging/git-spawn/git-spawn-classification.test.ts src/packaging/trace/trace-store-readers.test.ts src/ticket-mode/request-threads/request-thread-guard.test.ts
```
