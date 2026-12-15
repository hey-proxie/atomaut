HEY-99: `blankComments` now reads JSX text as text when its caller says the file is `.tsx` or `.jsx`, and the import walk (`localImports`, `importedNamesFor`) says so. An import written below JSX text that holds a backtick is followed again.

The block runs typecheck and lint, then the walk's own cases, `blankComments`'s cases (each JSX one held to TypeScript's comment ranges too) and readers, and the two tests that compare the copied walk with the toolchain.

On the base, the walk case and the JSX cases that the old scanner misread fail.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/lib/local-import-closure-strings.test.ts src/lib/blank-comments.test.ts src/lib/blank-comments-callers.test.ts src/packaging/bootstrap-copies-match-toolchain.test.ts src/packaging/row-claim-stale-rule.test.ts
```
