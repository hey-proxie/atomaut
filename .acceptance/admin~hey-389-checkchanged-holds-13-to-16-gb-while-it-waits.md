`npm run check:changed` chooses the tests in a child process (`scripts/check-plan.ts`) that ends before any stage starts, so the process that waits for the tests loads no TypeScript (HEY-389). On the same one-function change to `src/lib/git-env.ts`, it held 1,593,992 kB resident before and at most 112,484 kB after.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/check-changed-reuse.test.ts src/packaging/check-changed-selection.test.ts src/packaging/check-changed-stages.test.ts src/packaging/check-changed-warm-caches.test.ts src/lib/check-stamp.test.ts
```

Mutation: import `planWithReuse` from `check-plan.ts` into `check-changed.ts` as a value and call it in place of `planInChild`, and the case "the process that waits for the tests loads no TypeScript and not the planner, which does" fails.
