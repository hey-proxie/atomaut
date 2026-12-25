The overlap hold and the primary drift read `git status` (and the hold, `git diff`) NUL-separated, so a changed file with a space, an accent or ` -> ` in its name is seen under its real name, and a plan's `## Paths` can claim a path with a space (HEY-376).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/status-paths.test.ts src/ticket-mode/pool-start/pool-overlap.test.ts src/update-primary-dirty-paths.test.ts src/ticket-mode/plan-claims/overlap.test.ts
```

Mutation: drop `"-z"` from the `status` read in `changedFilesOf` (`src/ticket-mode/pool-start/pool-overlap.ts`), and the HEY-376 tests in `pool-overlap.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
