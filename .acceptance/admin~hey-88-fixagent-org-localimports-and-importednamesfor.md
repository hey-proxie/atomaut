HEY-88: the walk that follows relative imports (`localImports`, `importedNamesFor`) now follows an import written after a `/*` in a string. It reads each file through `blankComments`, which also reads a regex literal after a control statement's head or a block's `}` as one.

The block runs typecheck and lint, then the walk's own cases, `blankComments`'s cases and readers, the toolchain-parity test and the copy-header test. `src/lib/blank-comments-gh-readers.test.ts` (the closure requirements and the host drift walk over the ticket's entry) reaches the tool's `gh` readers through its imports, so this job cannot run it: CI's test job does, with the whole suite.

On the base, the four walk cases (two here, two in the `gh` file) and five new `blankComments` cases fail.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/lib/local-import-closure-strings.test.ts src/lib/blank-comments.test.ts src/lib/blank-comments-callers.test.ts src/packaging/bootstrap-copies-match-toolchain.test.ts src/packaging/org-health-fleet-and-copies.test.ts
```
