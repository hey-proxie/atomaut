HEY-47: `npm run check:changed` no longer runs a selected test again while nothing it depends on has changed since it passed. A record per checkout (`node_modules/.cache/check-changed/last-run.json`) holds the content of every file and the test files that passed; the paths changed since it go to `selectTests` itself (`scripts/test-reuse.ts`), so imports at any depth, named paths, tree readers, run-time loads and FALLBACK apply to reuse too. `--fresh`, CI, another Node and an unreadable record reuse nothing. CI's jobs are not touched.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-reuse.test.ts src/packaging/check-changed-selection.test.ts src/packaging/check-changed-lint-and-typecheck.test.ts
git diff --exit-code origin/main...HEAD -- .github/
```

Mutation: in `untouchedSince`, keep every pass of the record (drop the `reached` filter) and ten cases of `check-changed-reuse.test.ts` fail, among them the three-hop import, the named path, the tree reader and the failed-run cases.

Consumer-declaration: none -- no host file key or contract changes. One flag (`--fresh`) and one cache file are added to a worker command.
