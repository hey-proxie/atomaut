`worktree:whose` classifies the scopes present in the tree (the root `package.json`'s scope, else every `@scope` under `node_modules/`, else `@hey-proxie`) instead of a fixed `@hey-proxie`, so a consumer's own scope that resolves outside prints the `resolve OUTSIDE this worktree` line. Registry installs of other scopes are summed up in one line.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/worktree-scopes.test.ts src/packaging/worktree-owner.test.ts src/packaging/bootstrap-copies-match-toolchain.test.ts
```
