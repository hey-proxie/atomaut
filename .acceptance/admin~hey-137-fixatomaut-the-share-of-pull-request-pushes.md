# A worker's push waits for `check:changed` to have passed on the tree it pushes (HEY-137)

The ticket-mode hook refuses a push in a repository with a `check:changed` script until that command has passed on the tree of `HEAD`. `check:changed` stamps the tree it passed on and removes the stamp when a stage fails. A change to `eslint-suppressions.json` alone now lints the whole tree.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/check-stamp.test.ts src/ticket-mode/check-gate.test.ts src/packaging/lint-fallback-paths.test.ts src/ticket-mode/hook.test.ts
```
