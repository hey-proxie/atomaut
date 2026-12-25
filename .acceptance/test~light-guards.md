The unit tests of the primary checkout's guard, the shared stash guard and `primary:update` start no program. The runs of the real git hooks, the test host's preload and the real command are in end-to-end files that each start at most 50 programs, and no test title is gone.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/primary-checkout-guard.test.ts src/packaging/primary-checkout-guard.e2e.test.ts src/packaging/shared-stash-guard.test.ts src/packaging/shared-stash-guard.e2e.test.ts src/packaging/named-project-tree.e2e.test.ts src/packaging/named-project-tree-preload.e2e.test.ts src/packaging/named-project-tree-real-files.e2e.test.ts src/packaging/update-primary.test.ts src/packaging/update-primary.e2e.test.ts src/packaging/update-primary-lockfile.e2e.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
