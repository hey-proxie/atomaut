`check:changed` and the suite refuse a changeset that `changeset version` would stop on: one that names a package the repository does not have, gives an unknown bump level or has unreadable frontmatter. The message gives the right name. Before this, one wrong name stopped every release after it merged (HEY-303, step 1 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/changeset-packages.test.ts src/packaging/check-changed-stages.test.ts src/packaging/check-changed-selection.test.ts
```

Mutation: in `src/lib/changeset-packages.ts` make `fileProblems` skip the `named !== name` line, and the "names another package" test fails.

Consumer-declaration: none -- no host file key or contract changes.
