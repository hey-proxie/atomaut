The tick's import walk (`localImports` and `importedNamesFor` in `src/lib/local-import-closure.ts`) follows an import written after a `/*` inside a string, because it is now the walk of `@a11ign/toolchain` 0.17.3, which reads comments through `blankComments`. `src/lib/blank-comments.ts` is a declared copy of the toolchain's, compared with it by `src/packaging/bootstrap-copies-match-toolchain.test.ts`, which also probes the `/*`-in-a-string case on both functions and on `blankComments`.

Acceptance:
```bash
node -p "require('./node_modules/@a11ign/toolchain/package.json').version" | grep -x 0.17.3
node -p "require('./ui/node_modules/@a11ign/toolchain/package.json').version" | grep -x 0.17.3
grep -q '"@a11ign/toolchain": "^0.17.3"' package.json
grep -q '"@a11ign/toolchain": "0.17.3"' ui/package.json
head -3 src/lib/local-import-closure.ts | grep -q 'at 0.17.3'
! grep -n 'HEY-88\|HEY-99' <(head -6 src/lib/local-import-closure.ts | grep 'CHANGED FROM')
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/bootstrap-copies-match-toolchain.test.ts src/lib/local-import-closure-strings.test.ts src/lib/blank-comments.test.ts
```

Consumer-declaration: none. `src/lib/blank-comments.ts` keeps its exports (`blankComments`, `isJsxFile`) and its code; only its leading comment changes.
