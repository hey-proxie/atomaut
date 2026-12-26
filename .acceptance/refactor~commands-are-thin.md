Every program the command table names only starts its module: it begins with `#!` and exports nothing. Each still starts, and the tests that read the gate's source read the module it moved to.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/started-programs/bin-commands.test.ts src/packaging/started-programs/messaging-units-start.e2e.test.ts src/packaging/work-gate-source/work-gate-source.test.ts src/packaging/git-spawn/git-spawn-classification.test.ts src/packaging/row-state/row-mode-cycle.test.ts src/unpark-satisfied/owned-worktree.test.ts src/messaging/listen.test.ts src/messaging/replies/reply-cli.test.ts
```
