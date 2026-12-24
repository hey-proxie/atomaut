The worktree prune takes away the registration of a worktree whose folder is gone, pinning a detached commit `origin/main` lacks and anything staged first, and the monitoring rules stop counting a headless browser's refused sandbox as an error (HEY-364, step 2 of 2).

`vector.host.test.ts` needs a host with Vector 0.64.0, so it is not in the block.

Acceptance:
```bash
npx tsc --noEmit -p tsconfig.json
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/prune-worktrees src/prune-worktrees src/monitoring/own-journal
```
